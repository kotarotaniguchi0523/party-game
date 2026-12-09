/**
 * ルームのユースケース。どれも純粋な関数で、(状態, 操作, いまの時刻) から (次の状態, 送るメッセージ, アラームの時刻) を決める。
 * I/O（保存、配信、アラーム、ログ）はしない。それはサービス（service/room-service.ts）が、ここで決めたとおりに行う。
 *
 * 状態（RoomState）はどれも書き換えずに新しい値に置き換え、変わらないところは同じ値のまま返す。だから、最後に書いた状態と
 * 同じ値かどうかで、書く必要があるか（isDirty）が分かる。
 */
import type { Dataset } from "../../../shared/dataset";
import type {
  AdminAction,
  AdminRejectReason,
  BetRejectReason,
  ClientMessage,
  Pass,
  ServerMessage,
} from "../../../shared/protocol";
import type { Settings } from "../../../shared/rules";
import { doneOp } from "../domain/ledger";
import type { BetRefusal } from "../domain/ledger";
import { adminEvent, DURING_DEMO, startDemo, startRoom, stepDemo, stepRoom } from "../workflow/drive";
import type { DemoAction, DemoEvent, DemoSnapshot, RoomSnapshot } from "../workflow/drive";
import { alarmAtOf, snapshotOf } from "./view";

/** 送るメッセージと宛先（全員か、1人のメンバーの端末の全部）。 */
export type Outgoing = { to: "all" | { memberId: string }; message: ServerMessage };

/** ルームの状態。保存に入るのはこれだけ。 */
export type RoomState = {
  room: RoomSnapshot;
  /** 練習を開いているあいだだけ。 */
  demo: DemoSnapshot | null;
  /** メンバーごとの参加証の合言葉。 */
  tokens: Readonly<Record<string, string>>;
  /** 司会者の操作の版番号（RoomView.version）。 */
  version: number;
  /** いま司会者モードをオンにしているメンバー（ルームに1人だけ）。誰もいなければ null。 */
  host: string | null;
};

/**
 * ユースケースに渡す外のもの。`datasets` はルームを作ったときのもの、`now` はいまの時刻、`newId` は ID の出どころ。
 * `newId` は使う分だけ呼ぶ（参加を断るときに ID を使わない）ので、値でなく関数で渡す。
 */
export type Ctx = { datasets: readonly Dataset[]; now: number; newId: () => string };

/** ユースケースが決めたこと: 次の状態、送るメッセージ（送る順）、入れておくアラームの時刻（なければ null）。 */
export type Decision = { state: RoomState; out: Outgoing[]; alarmAt: number | null };

const decided = (state: RoomState, out: Outgoing[]): Decision => ({ state, out, alarmAt: alarmAtOf(state) });

/** 全員へのスナップショット。 */
const broadcast = (state: RoomState, ctx: Ctx): Outgoing[] => [{ to: "all", message: snapshotOf(state, ctx) }];

const rejected = (opId: string, reason: BetRejectReason) => ({ type: "bet.rejected", opId, reason }) as const;
const adminRejected = (version: number, reason: AdminRejectReason) =>
  ({ type: "admin.rejected", version, reason }) as const;
type AppliedBet = Extract<ServerMessage, { type: "bet.applied" }>;
/** 賭けを受け付けた知らせ。`coins` は受け付けたあとの残高で、そのチームの分を載せる。 */
const applied = (op: AppliedBet["op"], teamId: string, coins: Record<string, number>, demo: boolean): AppliedBet => ({
  type: "bet.applied",
  op,
  teamId,
  coins: coins[teamId] ?? 0,
  demo,
});

/** 部屋番号 `code` の新しいルーム。 */
export const createRoom = (datasets: readonly Dataset[], init: { code: string; settings: Settings }): RoomState => ({
  room: startRoom(datasets, init),
  demo: null,
  tokens: {},
  version: 0,
  host: null,
});

/** 最後に書いた状態 `written` から変わったか。変わっていなければ書かなくてよい（書き込みは無料枠で数える）。 */
export const isDirty = (written: RoomState | null, state: RoomState): boolean =>
  written === null ||
  state.room !== written.room ||
  state.demo !== written.demo ||
  state.tokens !== written.tokens ||
  state.version !== written.version ||
  state.host !== written.host;

/**
 * 締切時刻 + 猶予を過ぎていれば締める（過ぎたかは機械が `now` で決める）。アラームからも呼び、操作はすべてこれを通ってから処理する。
 * `carried` は、休止から戻したときに締めてまだ配っていない知らせ。締めたら全員に今の局面を配るので、それに含まれる。
 */
export function tick(state: RoomState, carried: readonly Outgoing[], ctx: Ctx): Decision {
  const room = stepRoom(ctx.datasets, state.room, { type: "deadline", now: ctx.now });
  if (room === null) return decided(state, [...carried]);
  const next = { ...state, room };
  return decided(next, broadcast(next, ctx));
}

/** メンバー `memberId` の端末から届いたメッセージ。 */
export function receive(
  state: RoomState,
  carried: readonly Outgoing[],
  memberId: string,
  message: ClientMessage,
  ctx: Ctx,
): Decision {
  const { state: current, out: closing } = tick(state, carried, ctx);
  const step = handle(current, memberId, message, ctx);
  // 締め切った分の全員への局面は、操作で全員に局面を送り直すなら重ねて送らない
  const resent = step.out.some(({ to, message: sent }) => to === "all" && sent.type === "room.snapshot");
  return decided(step.state, resent ? step.out : [...closing, ...step.out]);
}

/** 締めたあとの状態 `state` で、メンバー `memberId` のメッセージを処理する。 */
function handle(state: RoomState, memberId: string, message: ClientMessage, ctx: Ctx): Step {
  switch (message.type) {
    case "bet.place":
    case "bet.undo":
      return bet(state, memberId, message, ctx);
    case "member.update":
      return memberUpdate(state, memberId, message, ctx);
    case "admin":
      return admin(state, memberId, message.expectedVersion, message.action, ctx);
    case "host.claim":
      return claimHost(state, memberId, message.takeover, ctx);
    case "host.release":
      return releaseHost(state, memberId, ctx);
  }
}

/** 参加する。ニックネームは入口（サーバー関数の検査）で整えてある。 */
export function join(
  state: RoomState,
  input: { nickname: string; teamId: string | null },
  ctx: Ctx,
): (Decision & { pass: Pass }) | { error: "started" | "full" | "invalid" } {
  // 受け付けるかは ID によらない。断るときに ID を使わないよう、ID を作る前に確かめる
  const checked = state.room.check({ type: "join", memberId: "", ...input });
  // ロビーでない局面は参加を受け付けない
  if (checked.status === "unhandled") return { error: "started" };
  if (checked.status === "rejected") {
    return { error: checked.rejections[0].reasons[0].type === "full" ? "full" : "invalid" };
  }
  const memberId = ctx.newId();
  const room = stepRoom(ctx.datasets, state.room, { type: "join", memberId, ...input })!;
  const token = ctx.newId();
  const next = { ...state, room, tokens: { ...state.tokens, [memberId]: token } };
  return { ...decided(next, broadcast(next, ctx)), pass: { code: room.context.code, memberId, token } };
}

/**
 * 保存できなかった操作を、送った人にだけ断る。ほかの人にはまだ何も配っていない。
 * 却下の知らせは今あるものを使う（賭けは `invalid`、司会者の操作は `invalid`、名前とチームと司会者のオン・オフは今の状態で戻させる）。
 */
export function refuse(state: RoomState, memberId: string, message: ClientMessage, ctx: Ctx): Outgoing[] {
  const to = { memberId };
  switch (message.type) {
    case "bet.place":
    case "bet.undo":
      return [{ to, message: rejected(message.opId, "invalid") }];
    case "admin":
      return [{ to, message: adminRejected(state.version, "invalid") }];
    // 名前とチーム、司会者のオン・オフは、今の状態で戻させる
    case "member.update":
    case "host.claim":
    case "host.release":
      return [{ to, message: snapshotOf(state, ctx) }];
  }
}

type Step = { state: RoomState; out: Outgoing[] };

const withRoom = (state: RoomState, room: RoomSnapshot | null): RoomState | null => room && { ...state, room };
const withDemo = (state: RoomState, demo: DemoSnapshot | null): RoomState | null => demo && { ...state, demo };

function bet(
  state: RoomState,
  memberId: string,
  message: Extract<ClientMessage, { type: "bet.place" | "bet.undo" }>,
  ctx: Ctx,
): Step {
  const reply = (out: ServerMessage): Step => ({ state, out: [{ to: { memberId }, message: out }] });
  const { demo, room } = state;
  const inDemo = demo !== null;
  const before = (demo ?? room).context;
  const { teamId } = room.context.members.find((member) => member.id === memberId)!;
  // 同じ操作番号の操作（置いたチップか取り消し）をもう受け付けていたら、やり直さずに同じ結果を送った端末にだけ返す。
  // ほかの端末の操作と同じ番号は断る
  const done = doneOp(before, message.opId);
  if (done !== undefined) {
    const own = done.memberId === memberId;
    return reply(own ? applied(done.op, done.teamId, before.coins, inDemo) : rejected(message.opId, "invalid"));
  }
  const event = betEvent(message, memberId, teamId);
  if (event === null) return reply(rejected(message.opId, "invalid"));
  // 機械が理由を付けて断ったら、その理由を返す
  const checked = demo ? demo.check(event) : room.check(event);
  // 賭けを断る理由は台帳の理由だけ（`full` は参加にしか付かない）
  if (checked.status === "rejected") {
    return reply(rejected(message.opId, checked.rejections[0].reasons[0].type as BetRefusal));
  }
  // 受付中でない局面は機械が受け付けない。記録せずに断る
  const next = demo ? withDemo(state, stepDemo(demo, event)) : withRoom(state, stepRoom(ctx.datasets, room, event));
  if (next === null) return reply(rejected(message.opId, "closed"));
  const after = (next.demo ?? next.room).context;
  // 機械が受け付けた操作は、受け付けたあとの台帳に必ずある（置いたチップか、取り消しの記録）
  const accepted = doneOp(after, message.opId);
  if (accepted === undefined) throw new Error(`accepted bet is missing: ${message.opId}`);
  return {
    state: next,
    out: [{ to: "all", message: applied(accepted.op, accepted.teamId, after.coins, inDemo) }],
  };
}

/**
 * 機械に渡す賭けの操作。どのチームにも入っていない人（司会だけの人）は置けない（null）。
 * 取り消しはチームを見ないので、チームを抜ける前に置いたチップは外せる。
 */
function betEvent(
  message: Extract<ClientMessage, { type: "bet.place" | "bet.undo" }>,
  memberId: string,
  teamId: string | null,
): Extract<DemoEvent, { type: "bet.place" | "bet.undo" }> | null {
  if (message.type === "bet.undo") return { ...message, memberId };
  return teamId === null ? null : { ...message, memberId, teamId };
}

/** 名前とチームの変更。受け付けなかったら、送った端末に今の局面を返して表示を戻させる。 */
function memberUpdate(
  state: RoomState,
  memberId: string,
  message: Extract<ClientMessage, { type: "member.update" }>,
  ctx: Ctx,
): Step {
  const room = stepRoom(ctx.datasets, state.room, { ...message, memberId });
  if (room === null) return { state, out: [{ to: { memberId }, message: snapshotOf(state, ctx) }] };
  // 同じ名前とチームを選び直しただけなら、保存も配信もしない
  const unchanged = JSON.stringify(room.context.members) === JSON.stringify(state.room.context.members);
  if (unchanged) return { state, out: [] };
  const next = { ...state, room };
  return { state: next, out: broadcast(next, ctx) };
}

function admin(state: RoomState, memberId: string, expectedVersion: number, action: AdminAction, ctx: Ctx): Step {
  const reject = (reason: AdminRejectReason): Step => ({
    state,
    out: [{ to: { memberId }, message: adminRejected(state.version, reason) }],
  });
  // 司会者はルームに1人だけ。いまの司会者でない人の操作は、版番号より先に断る
  if (state.host !== memberId) return reject("notHost");
  if (expectedVersion !== state.version) return reject("stale");
  const next = adminStep(state, action, ctx);
  if (next === null) return reject("invalid");
  // 送った人が次の操作を送れるよう、結果の局面のあとに受け付けたことを返す
  return { state: next, out: [...broadcast(next, ctx), { to: { memberId }, message: { type: "admin.accepted" } }] };
}

/**
 * 司会者モードをオンにする。誰もオンにしていないか、もう自分なら受け付ける。ほかの人がオンにしていれば、
 * `takeover`（代わると確かめた）のときだけ代わり、そうでなければ送った人にだけ、いまの司会者を知らせる。
 */
function claimHost(state: RoomState, memberId: string, takeover: boolean, ctx: Ctx): Step {
  const joined = state.room.context.members.some((member) => member.id === memberId);
  if (!joined || state.host === memberId) return { state, out: [] };
  if (state.host !== null && !takeover) {
    return { state, out: [{ to: { memberId }, message: { type: "host.busy", hostId: state.host } }] };
  }
  const next = { ...state, host: memberId };
  return { state: next, out: broadcast(next, ctx) };
}

/** 司会者モードをオフにする。自分がオンにしているときだけ。 */
function releaseHost(state: RoomState, memberId: string, ctx: Ctx): Step {
  if (state.host !== memberId) return { state, out: [] };
  const next = { ...state, host: null };
  return { state: next, out: broadcast(next, ctx) };
}

/** 司会者の操作を通した次の状態。受け付けなければ null。 */
function adminStep(state: RoomState, action: AdminAction, ctx: Ctx): RoomState | null {
  const { room, demo } = state;
  switch (action.kind) {
    case "demoStart": {
      const opens = demo === null && room.hasTag("demoAllowed");
      return opens ? { ...state, demo: startDemo(room.context.teams.map((t) => t.id)) } : null;
    }
    case "demoReveal":
    case "demoRetry":
      return withDemo(state, stepDemo(demo, { type: action.kind }));
    case "demoEnd":
      return demo ? { ...state, demo: null } : null;
    default: {
      // デモ中は本番を進めない。ただしロビーで開いたデモからの開始（デモを閉じて進める）、
      // 開示から入ったデモ中の開示の取り消し（例外45）、ロビーのデモ中のチーム追加（決定18）は通す
      const passes = demo === null || DURING_DEMO.has(action.kind);
      return passes ? roomStep(state, action, ctx) : null;
    }
  }
}

/** 司会者の操作を本番の機械に通した次の状態。受け付けなければ null。 */
function roomStep(state: RoomState, action: Exclude<AdminAction, DemoAction>, ctx: Ctx): RoomState | null {
  const { room } = state;
  const next = stepRoom(ctx.datasets, room, adminEvent(action, ctx.now));
  if (next === null) return null;
  // 局面か歌手が変わったときだけ版番号を上げる。設定やチームの追加では、ほかの司会者の操作を古くしない
  const moved = next.value !== room.value || next.context.artistId !== room.context.artistId;
  return {
    ...state,
    room: next,
    demo: demoAlong(state.demo, action.kind, next),
    version: moved ? state.version + 1 : state.version,
  };
}

/** 本番を進めたあとのデモ。開いていなければ null のまま。 */
function demoAlong(demo: DemoSnapshot | null, kind: AdminAction["kind"], room: RoomSnapshot): DemoSnapshot | null {
  switch (kind) {
    // ロビーで開いたデモからの開始は、デモを閉じて進める
    case "startGame":
      return null;
    // デモ中に増えたチームにも練習用のコインを配る（デモを開いていなければ何もしない）
    case "addTeam":
      return stepDemo(demo, { type: "addTeam", teamId: room.context.teams.at(-1)!.id }) ?? demo;
    default:
      return demo;
  }
}
