/**
 * 端末が送って返事を待つあいだの流れ（atomWithReducer の reducer）。atoms.ts の pendingOps（賭けの返事待ち）、
 * adminRequest（司会者の操作）、hostRequest（司会者モードのオン・オフ）がこれで移り変わる。atom はここに作らない。
 */
import type { AdminAction } from "../shared/protocol";
import type { Chip } from "../shared/rules";

/** 送ったが、まだ返事が来ていない操作。 */
export type PendingOp = PlaceOp | { kind: "undo"; opId: string; target: string };
/** 送ったが、まだ返事が来ていない置いたチップ。 */
export type PlaceOp = { kind: "place"; opId: string; wordId: string; amount: Chip };
/**
 * 司会者の操作の流れ。確認ダイアログで聞いている（confirming）か、送って返事を待っている（sending）。
 * `removing` はチームの削減を送ったときに外す最後のチームの ID（返事を待たずに外して見せる）。ほかの操作では null。
 */
export type AdminRequest =
  | { status: "idle" }
  | { status: "confirming"; action: AdminAction }
  | { status: "sending"; action: AdminAction; removing: string | null };
/**
 * 司会者モードのオン・オフの流れ。送って、まだそうなっていない（sending。`on` は送った値で、スイッチは返事を待たずにこれを見せる）か、
 * オンを送ったらほかの人がオンにしていて、代わるかを聞いている（asking）。
 */
export type HostRequest = { status: "idle" } | { status: "sending"; on: boolean } | { status: "asking" };
/** 返事待ちの操作の列に起きること。送った、返事が届いた（受け付けたか断られた）、つなぎ直して返事が失われた。 */
export type PendingEvent = { type: "sent"; op: PendingOp } | { type: "settled"; opId: string } | { type: "lost" };
/** 司会者の操作の流れに起きること。 */
export type AdminEvent =
  /** 確認ダイアログで聞く。 */
  | { type: "ask"; action: AdminAction }
  /** 送った。 */
  | { type: "send"; action: AdminAction; removing: string | null }
  /** 確認ダイアログでやめた。局面が進んだ（開いていた確認ダイアログを閉じる）。 */
  | { type: "cancel" }
  /** 返事が届いた（受け付けたか断った）か、つなぎ直して返事が失われた。 */
  | { type: "settled" };
/** 司会者モードのオン・オフの流れに起きること。 */
export type HostEvent =
  /** オン（true）かオフ（false）を送った。代わる（takeover）のもオンを送る。 */
  | { type: "send"; on: boolean }
  /** `host.busy` が届いた（ほかの人がオンにしていた）。 */
  | { type: "busy" }
  /** 局面で司会者が代わった。`mine` は代わった先がこの端末のメンバーか。 */
  | { type: "moved"; mine: boolean }
  /** 代わるのをやめた。 */
  | { type: "cancel" }
  /** つなぎ直して、返事が失われた。 */
  | { type: "lost" };
/**
 * 返事待ちの操作の列。送ったら後ろに足し、返事が届いたらその操作だけを外す（ない操作の返事では列を変えない）。
 * つなぎ直したら返事は届かないので空にする。
 */
export function trackPending(ops: readonly PendingOp[], event: PendingEvent): readonly PendingOp[] {
  switch (event.type) {
    case "sent":
      return [...ops, event.op];
    case "settled":
      return ops.some((op) => op.opId === event.opId) ? ops.filter((op) => op.opId !== event.opId) : ops;
    case "lost":
      return [];
  }
}

export const IDLE: AdminRequest = { status: "idle" };
/**
 * 司会者の操作の流れ。返事を待っているあいだは、聞くことも送ることもしない。確認ダイアログを閉じるのは聞いているときだけ、
 * 返事待ちを終えるのは待っているときだけ（ほかのときは前と同じ値を返す）。
 */
export function adminFlow(state: AdminRequest, event: AdminEvent): AdminRequest {
  switch (event.type) {
    case "ask":
      return state.status === "sending" ? state : { status: "confirming", action: event.action };
    case "send":
      return state.status === "sending" ? state : { status: "sending", action: event.action, removing: event.removing };
    case "cancel":
      return state.status === "confirming" ? IDLE : state;
    case "settled":
      return state.status === "sending" ? IDLE : state;
  }
}

export const HOST_IDLE: HostRequest = { status: "idle" };
/**
 * 司会者モードのオン・オフの流れ。オンを送って待っているときの `host.busy` だけで代わるかを聞く（`host.busy` は同じ参加証の
 * すべての接続に届くので、ほかのタブで送った分では聞かない）。送ったのがオフなら、`host.busy` は待つのを終えるだけ。
 * 待つのを終えるのは、局面で司会者が送ったとおりに代わったときだけ（ほかの人の局面が先に届いても待つ）。
 * 代わるかを聞いているあいだに司会者が代わったら、聞くのをやめる。ほかのときは前と同じ値を返す。
 */
export function hostFlow(state: HostRequest, event: HostEvent): HostRequest {
  switch (event.type) {
    case "send":
      return { status: "sending", on: event.on };
    case "busy":
      if (state.status !== "sending") return state;
      return state.on ? { status: "asking" } : HOST_IDLE;
    case "moved":
      if (state.status === "asking" || (state.status === "sending" && state.on === event.mine)) return HOST_IDLE;
      return state;
    case "cancel":
      return state.status === "asking" ? HOST_IDLE : state;
    case "lost":
      return HOST_IDLE;
  }
}
