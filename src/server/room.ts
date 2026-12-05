import { env } from "cloudflare:workers";
import { type Connection, type ConnectionContext, getServerByName, Server, type WSMessage } from "partyserver";
import * as v from "valibot";
import { dataVersion, datasets } from "virtual:datasets";
import { ClientMessageSchema, CLOSE_REFUSED, PassSchema, type JoinRoomResult, type RoomPeek } from "../shared/protocol";
import type { Settings } from "../shared/rules";
import { type Outgoing, RoomCore, type RoomCoreDeps, type SavedRoom } from "./room-core";

type Stored = { saved: SavedRoom; touchedAt: number };
/** 接続に持たせる参加証。メッセージのたびに確かめる。 */
type Who = { memberId: string; token: string };

/** 届いたメッセージ。JSON の文字列でなければ捨てる。 */
const IncomingSchema = v.pipe(v.string(), v.parseJson(), ClientMessageSchema);
const deps: RoomCoreDeps = { datasets, dataVersion, now: Date.now, newId: () => crypto.randomUUID() };
/** 接続に付ける札。参加証のメンバーの ID の形（64 文字まで）でなければ付けない（札は 256 文字まで）。 */
const memberTag = (memberId: string) => `member:${memberId}`;
/** これだけ操作がなければ、同じ部屋番号を新しいルームに使ってよい。 */
const STALE_MS = 12 * 60 * 60 * 1000;
/** 誰も入っていないルームは、これだけで番号を空ける（作るだけ作って番号を使い切られないように）。 */
const EMPTY_MS = 10 * 60 * 1000;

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
    if (!stored) return;
    // データセットの版が今と違えば null（前のデータで始めたルームは続けない）
    this.#core = RoomCore.restore(deps, stored.saved);
    this.#touchedAt = stored.touchedAt;
  }

  /** 送った人にだけ返せるよう、接続にメンバーの ID を付ける。確かめるのは onConnect。 */
  getConnectionTags(_connection: Connection, ctx: ConnectionContext): string[] {
    const memberId = new URL(ctx.request.url).searchParams.get("memberId");
    return v.is(PassSchema.entries.memberId, memberId) ? [memberTag(memberId)] : [];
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
    const core = this.#core;
    const keep = core?.memberCount === 0 ? EMPTY_MS : STALE_MS;
    if (core && core.phase !== "closed" && Date.now() - this.#touchedAt < keep) return false;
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

  /** 保存して、配って、アラームを締切時刻に合わせる。保存できなかった操作を端末に見せないよう、保存が先。 */
  #commit(out: Outgoing[]): void {
    const core = this.#core!;
    this.#touchedAt = Date.now();
    this.ctx.storage.kv.put<Stored>("room", { saved: core.save(), touchedAt: this.#touchedAt });
    for (const { to, message } of out) {
      const text = JSON.stringify(message);
      if (to === "all") this.broadcast(text);
      else for (const connection of this.getConnections(memberTag(to.memberId))) connection.send(text);
    }
    const alarmAt = core.alarmAt();
    if (alarmAt === this.#alarmAt) return;
    this.#alarmAt = alarmAt;
    void (alarmAt === null ? this.ctx.storage.deleteAlarm() : this.ctx.storage.setAlarm(alarmAt));
  }
}

// 同じ Worker の Durable Object へのバインディングは cloudflare.config.ts から型が付かない（worker を名前で指すため）ので、ここで1回だけ付ける
export const roomOf = (code: string) => getServerByName(env.ROOM as DurableObjectNamespace<Room>, code);
