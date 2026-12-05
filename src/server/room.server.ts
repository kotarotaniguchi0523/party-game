import { env } from "cloudflare:workers";
import { type Connection, type ConnectionContext, getServerByName, Server, type WSMessage } from "partyserver";
import * as v from "valibot";
import { dataVersion, datasets } from "virtual:datasets";
import type { Dataset } from "../shared/dataset";
import { ClientMessageSchema, CLOSE_REFUSED, type JoinRoomResult, type RoomPeek } from "../shared/protocol";
import type { Settings } from "../shared/rules";
import { makeLog, requestIdOf } from "./log.server";
import { type Outgoing, RoomCore, type RoomCoreDeps, type SavedRoom } from "./room-core";

type Stored = { saved: SavedRoom; touchedAt: number };
/** ルームを作ったときのデータセットとその版。作るときに1回だけ置き、新しい版を上げてもこのルームはこれを使い続ける。 */
type StoredData = { version: string; datasets: readonly Dataset[] };
/** 接続に持たせる参加証。メッセージのたびに確かめる。 */
type Who = { memberId: string; token: string };

/** 届いたメッセージ。JSON の文字列でなければ捨てる。 */
const IncomingSchema = v.pipe(v.string(), v.parseJson(), ClientMessageSchema);
const depsFor = (datasets: readonly Dataset[]): RoomCoreDeps => ({
  datasets,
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
 * メッセージを渡し、返ってきたものを配り、操作のたびに保存し、締め切りのアラームを合わせる。
 */
export class Room extends Server<Env> {
  // 待っている間は稼働時間として数えない（Hibernation API）
  static options = { hibernate: true };

  #core: RoomCore | null = null;
  #touchedAt = 0;
  /** いま入れてあるアラームの時刻。起きた直後は分からないので undefined にし、最初の保存で1回入れ直す。 */
  #alarmAt: number | null | undefined;

  // 休止から起きるたびに呼ばれる。締切時刻を過ぎていれば RoomCore が締め切り、次の配信に載せる
  onStart(): void {
    // 端末の生存確認（ping）には、休止から起こさずに pong を返す
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    const stored = this.ctx.storage.kv.get<Stored>("room");
    const data = this.ctx.storage.kv.get<StoredData>("data");
    // データを一緒に置いていないルーム（置くようにする前に作ったもの）は続けない
    if (!stored || !data) return;
    // いまの版で作ったルームは、読み込み済みのデータ（とそこから作った機械）を使い回す
    const own = data.version === dataVersion ? datasets : data.datasets;
    this.#core = RoomCore.restore(depsFor(own), stored.saved);
    this.#touchedAt = stored.touchedAt;
    // 機械の版が違う保存は戻さない。ルームはなかったことになり、同じ番号で作り直せる
    if (!this.#core) makeLog(this.env, crypto.randomUUID()).info("room discarded", { room: this.name });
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
      return connection.close(CLOSE_REFUSED, "refused");
    }
    connection.setState(who);
    // 盤面を描くデータを局面より先に送る
    connection.send(dataTextOf(this.#core));
    connection.send(JSON.stringify(this.#core.snapshot()));
  }

  onMessage(connection: Connection<Who>, raw: WSMessage): void {
    const who = connection.state;
    // 同じ部屋番号で作り直す前のルームにいた端末から、遅れて届いたメッセージは捨てる
    if (!who || !this.#core?.authenticate(who.memberId, who.token)) return;
    const message = v.safeParse(IncomingSchema, raw);
    if (message.success) this.#commit(this.#core.handle(who.memberId, message.output));
  }

  onAlarm(): void {
    // 鳴ったアラームは消えている。まだ締められなければ入れ直せるよう、分からないことにする
    this.#alarmAt = undefined;
    if (this.#core) this.#commit(this.#core.deadline());
  }

  // ---- サーバー関数から呼ぶ（Durable Object の RPC） ----

  /** この部屋番号でルームを作る。使われている番号なら false。 */
  create(settings: Settings): boolean {
    if (this.#core?.inUse(Date.now() - this.#touchedAt)) return false;
    if (this.#core) {
      // RPC にはリクエストがないので、requestId はその場で作る。サーバー関数のログとは room で突き合わせる
      makeLog(this.env, crypto.randomUUID()).info("room replaced", { room: this.name, phase: this.#core.phase });
    }
    for (const connection of this.getConnections()) connection.close(CLOSE_REFUSED, "replaced");
    // いま入っているデータセットをこのルームのものとして置く（保存は操作のたびだが、データは作るときだけ）
    this.ctx.storage.kv.put<StoredData>("data", { version: dataVersion, datasets });
    this.#core = RoomCore.create(depsFor(datasets), { code: this.name, settings });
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
    this.#commit(result.out);
    return { pass: result.pass };
  }

  /** 保存して、配って、アラームを締切時刻に合わせる。保存できなかった操作を端末に見せないよう、保存が先。 */
  #commit(out: Outgoing[]): void {
    const core = this.#core!;
    this.#touchedAt = Date.now();
    this.ctx.storage.kv.put<Stored>("room", { saved: core.save(), touchedAt: this.#touchedAt });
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
    const alarmAt = core.alarmAt();
    if (alarmAt === this.#alarmAt) return;
    this.#alarmAt = alarmAt;
    void (alarmAt === null ? this.ctx.storage.deleteAlarm() : this.ctx.storage.setAlarm(alarmAt));
  }
}

// 同じ Worker の Durable Object へのバインディングは cloudflare.config.ts から型が付かない（worker を名前で指すため）ので、ここで1回だけ付ける
export const roomOf = (code: string) => getServerByName(env.ROOM as DurableObjectNamespace<Room>, code);
