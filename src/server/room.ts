import { type Connection, type ConnectionContext, Server, type WSMessage } from "partyserver";
import * as v from "valibot";
import { dataVersion, datasets } from "virtual:datasets";
import { ClientMessageSchema, CLOSE_REFUSED, type JoinRoomResult, type RoomPeek } from "../shared/protocol";
import type { Settings } from "../shared/rules";
import { type Outgoing, RoomCore, type RoomCoreDeps, type SavedRoom } from "./room-core";

type Stored = { saved: SavedRoom; touchedAt: number };
/** 接続に持たせる参加証。メッセージのたびに確かめる。 */
type Who = { memberId: string; token: string };

/** 届いたメッセージ。JSON の文字列でなければ捨てる。 */
const IncomingSchema = v.pipe(v.string(), v.parseJson(), ClientMessageSchema);
const deps: RoomCoreDeps = { datasets, dataVersion, now: Date.now, newId: () => crypto.randomUUID() };
/** 接続に付ける札。メンバーの ID は UUID なので、それより長いものは付けない（札は 256 文字まで）。 */
const MEMBER_ID_MAX = 64;
const memberTag = (memberId: string) => `member:${memberId}`;
/** これだけ操作がなければ、同じ部屋番号を新しいルームに使ってよい。 */
const STALE_MS = 12 * 60 * 60 * 1000;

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
    const stored = this.ctx.storage.kv.get<Stored>("room");
    // データセットを入れ替えて公開したあとは、前のデータで始めたルームを続けない（曲やオッズが食い違うため）
    if (!stored || stored.saved.dataVersion !== dataVersion) return;
    this.#core = RoomCore.restore(deps, stored.saved);
    this.#touchedAt = stored.touchedAt;
  }

  /** 送った人にだけ返せるよう、接続にメンバーの ID を付ける。確かめるのは onConnect。 */
  getConnectionTags(_connection: Connection, ctx: ConnectionContext): string[] {
    const memberId = new URL(ctx.request.url).searchParams.get("memberId");
    return memberId && memberId.length <= MEMBER_ID_MAX ? [memberTag(memberId)] : [];
  }

  onConnect(connection: Connection<Who>, ctx: ConnectionContext): void {
    const params = new URL(ctx.request.url).searchParams;
    const who = { memberId: params.get("memberId") ?? "", token: params.get("token") ?? "" };
    if (!this.#core?.authenticate(who.memberId, who.token)) return connection.close(CLOSE_REFUSED, "refused");
    connection.setState(who);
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
    const inUse = this.#core && this.#core.peek().phase !== "closed" && Date.now() - this.#touchedAt < STALE_MS;
    if (inUse) return false;
    for (const connection of this.getConnections()) connection.close(CLOSE_REFUSED, "replaced");
    this.#core = RoomCore.create(deps, { code: this.name, settings });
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

  /** 配って、保存して、アラームを締切時刻に合わせる。 */
  #commit(out: Outgoing[]): void {
    const core = this.#core!;
    for (const { to, message } of out) {
      const text = JSON.stringify(message);
      if (to === "all") this.broadcast(text);
      else for (const connection of this.getConnections(memberTag(to.memberId))) connection.send(text);
    }
    this.#touchedAt = Date.now();
    this.ctx.storage.kv.put<Stored>("room", { saved: core.save(), touchedAt: this.#touchedAt });
    const alarmAt = core.alarmAt();
    if (alarmAt === this.#alarmAt) return;
    this.#alarmAt = alarmAt;
    void (alarmAt === null ? this.ctx.storage.deleteAlarm() : this.ctx.storage.setAlarm(alarmAt));
  }
}
