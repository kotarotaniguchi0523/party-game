import { env } from "cloudflare:workers";
import { getServerByName, Server } from "partyserver";
import type { Connection, ConnectionContext, WSMessage } from "partyserver";
import * as v from "valibot";
import { datasets, dataVersion } from "virtual:datasets";
import type { Dataset } from "../shared/dataset";
import { ClientMessageSchema, CLOSE_REFUSED } from "../shared/protocol";
import type { JoinRoomResult, RoomPeek } from "../shared/protocol";
import type { Settings } from "../shared/rules";
import { makeLog, requestIdOf } from "./log.server";
import { RoomCore } from "./room-core";
import type { Outgoing, RoomCoreDeps, SavedRoom } from "./room-core";

type Stored = { saved: SavedRoom; touchedAt: number };
/** ルームを作ったときのデータセットとその版。作るときに1回だけ置き、新しい版を上げてもこのルームはこれを使い続ける。 */
type StoredData = { version: string; datasets: readonly Dataset[] };
/** 接続に持たせる参加証（メッセージのたびに確かめる）と、メッセージの残りの枠（`at` に数え直した時刻）。 */
type Who = { memberId: string; token: string; allowance: number; at: number };

/**
 * 1つの接続から受けるメッセージの枠。1秒に RATE 通ずつ戻り、BURST 通までためられる（トークンバケツ）。
 * いちばん速い連打（10 のチップを続けて置く）でも人の指では届かない多さにする。ping はルームに届かないので数えない。
 * 枠は接続に持たせるので、休止から起きても続く。
 */
const BURST = 40;
const RATE = 20;

/** 届いたメッセージ。JSON の文字列でなければ捨てる。 */
const IncomingSchema = v.pipe(v.string(), v.parseJson(), ClientMessageSchema);
const depsFor = (own: readonly Dataset[]): RoomCoreDeps => ({
  datasets: own,
  now: Date.now,
  newId: () => crypto.randomUUID(),
});
/** 端末に送る `room.data` の文字列。データセットは変わらないので、データセットの組ごとに1回だけ作る。 */
const dataTexts = new WeakMap<readonly Dataset[], string>();
function dataTextOf(core: RoomCore): string {
  let text = dataTexts.get(core.datasets);
  if (text === undefined) dataTexts.set(core.datasets, (text = JSON.stringify(core.data())));
  return text;
}

/**
 * ルームの Durable Object（部屋番号ごとに1つ）。ルールは RoomCore が持ち、ここは橋渡しだけをする:
 * メッセージを渡し、返ってきたものを配り、変わったときだけ保存し、締め切りのアラームを合わせる。
 */
export class Room extends Server<Env> {
  // 待っている間は稼働時間として数えない（Hibernation API）
  static options = { hibernate: true };

  #core: RoomCore | null = null;
  #touchedAt = 0;
  /** いま入れてあるアラームの時刻（null はなし）。起きた直後は分からないので undefined にし、最初の保存で1回入れ直す。 */
  #alarmAt: number | null | undefined;

  // 休止から起きるたびに呼ばれる。締切時刻を過ぎていれば RoomCore が締め切り、次の配信に載せる
  onStart(): void {
    // 端末の生存確認（ping）には、休止から起こさずに pong を返す
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    this.#load();
  }

  onConnect(connection: Connection<Who>, ctx: ConnectionContext): void {
    const params = new URL(ctx.request.url).searchParams;
    const who = { memberId: params.get("memberId") ?? "", token: params.get("token") ?? "" };
    if (!this.#core?.authenticate(who.memberId, who.token)) {
      // 参加証そのものはログに入れない
      makeLog(this.env, requestIdOf(ctx.request)).warn("room connection refused", {
        room: this.name,
        reason: this.#core ? "pass" : "noRoom",
      });
      connection.close(CLOSE_REFUSED, "refused");
      return;
    }
    connection.setState({ ...who, allowance: BURST, at: Date.now() });
    // 盤面を描くデータを局面より先に送る
    connection.send(dataTextOf(this.#core));
    connection.send(JSON.stringify(this.#core.snapshot()));
  }

  onMessage(connection: Connection<Who>, raw: WSMessage): void {
    const who = connection.state;
    // 同じ部屋番号で作り直す前のルームにいた端末から、遅れて届いたメッセージは捨てる
    if (!who || !this.#core?.authenticate(who.memberId, who.token)) return;
    // 枠を使い切った接続は、壊れた端末か悪意とみて切る（保存と配信で無料枠を食わせない）
    const now = Date.now();
    const allowance = Math.min(BURST, who.allowance + ((now - who.at) * RATE) / 1000) - 1;
    if (allowance < 0) {
      // 切ったあとに届いていた分では、記録も切り直しもしない
      if (connection.readyState !== WebSocket.OPEN) return;
      this.#log().warn("room flood", { room: this.name });
      connection.close(1008, "too many messages");
      return;
    }
    connection.setState({ ...who, allowance, at: now });
    const message = v.safeParse(IncomingSchema, raw);
    if (!message.success) return;
    // 保存できなかった操作は、保存してある状態に戻してから、送った人にだけ断る
    if (!this.#commit(this.#core.handle(who.memberId, message.output))) {
      // #commit は保存に失敗すると保存してある状態を読み直し、読めなければ #core は null になる。TypeScript は呼び出しの
      // あとも this.#core の絞り込みを残すので、ここで null を確かめる式を「いらない」と見る
      // oxlint-disable-next-line typescript/no-unnecessary-condition
      this.#send(this.#core?.refuse(who.memberId, message.output) ?? []);
    }
  }

  onAlarm(): void {
    // 鳴ったアラームは消えている。締めたら消さずに済み、まだ締められなければ入れ直す
    this.#alarmAt = null;
    // 保存できなければ投げて、ランタイムにアラームをやり直させる（2秒から間をあけて6回まで）
    if (this.#core && !this.#commit(this.#core.deadline())) throw new Error("room save failed");
  }

  // ---- サーバー関数から呼ぶ（Durable Object の RPC） ----

  /** この部屋番号でルームを作る。使われている番号なら false。 */
  create(settings: Settings): boolean {
    if (this.#core?.inUse(Date.now() - this.#touchedAt)) return false;
    const core = RoomCore.create(depsFor(datasets), { code: this.name, settings });
    // いま入っているデータセットをこのルームのものとして、局面と一緒に置く（データは作るときだけ）。
    // 書けなければ投げ、前のルームはそのまま残る
    this.ctx.storage.transactionSync(() => {
      this.ctx.storage.kv.put<StoredData>("data", { version: dataVersion, datasets });
      this.#write(core);
    });
    if (this.#core) {
      this.#log().info("room replaced", { room: this.name, phase: this.#core.phase });
    }
    for (const connection of this.getConnections()) connection.close(CLOSE_REFUSED, "replaced");
    this.#core = core;
    this.#commit([]);
    return true;
  }

  peek(): RoomPeek | null {
    return this.#core?.peek() ?? null;
  }

  join(input: { nickname: string; teamId: string }): JoinRoomResult {
    if (!this.#core) return { error: "notFound" };
    const result = this.#core.join(input);
    if ("error" in result) return result;
    // 保存できなければ投げる（サーバー関数は 500 を返す）
    if (!this.#commit(result.out)) throw new Error("room save failed");
    return { pass: result.pass };
  }

  /** RPC や WebSocket のメッセージにはリクエストがないので、requestId はその場で作る。サーバー関数のログとは room で突き合わせる。 */
  #log() {
    return makeLog(this.env, crypto.randomUUID());
  }

  /** 保存してある局面から戻す。起きたときと、保存できなかったときに呼ぶ。 */
  #load(): void {
    const stored = this.ctx.storage.kv.get<Stored>("room");
    const data = this.ctx.storage.kv.get<StoredData>("data");
    // データを一緒に置いていないルーム（置くようにする前に作ったもの）は続けない
    if (!stored || !data) {
      this.#core = null;
      return;
    }
    // いまの版で作ったルームは、読み込み済みのデータ（とそこから作った機械）を使い回す
    const own = data.version === dataVersion ? datasets : data.datasets;
    this.#core = RoomCore.restore(depsFor(own), stored.saved);
    this.#touchedAt = stored.touchedAt;
    // 機械の版が違う保存は戻さない。ルームはなかったことになり、同じ番号で作り直せる
    if (!this.#core) this.#log().info("room discarded", { room: this.name });
  }

  /** 局面を書く。部屋番号を空けるかの目安にする最後の操作の時刻も一緒に置く。 */
  #write(core: RoomCore): void {
    const touchedAt = Date.now();
    this.ctx.storage.kv.put<Stored>("room", { saved: core.save(), touchedAt });
    this.#touchedAt = touchedAt;
  }

  /**
   * 変わったときだけ保存して、配って、アラームを締切時刻に合わせる。保存できなかった操作を端末に見せないよう、保存が先。
   * 却下や重複のように何も変わらない操作は書かない（書き込みは無料枠で1日10万行まで）。そうした操作は最後の操作にも数えない。
   * 書けなければ（無料枠を使い切ったときなど）、覚えている状態を保存してある状態に戻し、何も配らずに false。
   */
  #commit(out: Outgoing[]): boolean {
    const core = this.#core!;
    const { dirty } = core;
    if (dirty) {
      try {
        this.#write(core);
      } catch (error) {
        this.#log().error("room save failed", error, { room: this.name });
        this.#load();
        return false;
      }
    }
    this.#send(out);
    const alarmAt = core.alarmAt();
    // 変わっていなければ、入れてあるアラームは合っている（起きた直後で分からなくても触らない）
    if (alarmAt === this.#alarmAt || (!dirty && this.#alarmAt === undefined)) return true;
    this.#alarmAt = alarmAt;
    void (alarmAt === null ? this.ctx.storage.deleteAlarm() : this.ctx.storage.setAlarm(alarmAt));
    return true;
  }

  #send(out: Outgoing[]): void {
    for (const { to, message } of out) {
      const text = JSON.stringify(message);
      if (to === "all") this.broadcast(text);
      else {
        // 接続の ID や札は端末が決められるので使わず、onConnect で確かめた参加証で送り先を選ぶ
        for (const connection of this.getConnections<Who>()) {
          if (connection.state?.memberId === to.memberId) connection.send(text);
        }
      }
    }
  }
}

// 同じ Worker の Durable Object へのバインディングは cloudflare.config.ts から型が付かない（worker を名前で指すため）ので、ここで1回だけ付ける
export const roomOf = async (code: string): Promise<DurableObjectStub<Room>> =>
  getServerByName(env.ROOM as DurableObjectNamespace<Room>, code);
