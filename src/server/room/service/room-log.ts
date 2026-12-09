/**
 * ルームの出来事のログ。ユースケースと RoomCore は I/O を持たないので、ログはサービス（room-service.ts）が書く。
 * ここは、RoomCore が返したもの（全員に配る局面、送った人への却下）から、何を書くかを決めるだけ。
 *
 * 本番（info）では局面が移ったときと、司会者が代わったときだけ 1 行書く。賭けごとには書かない（20 人のゲームで 2,000 通を超えるため）。
 * 却下したメッセージは、検証（debug）でだけ理由を 1 行書く。どの行にも、ニックネーム、参加証、メンバーの ID は入れない。
 */
import * as v from "valibot";
import { PhaseSchema } from "../../../shared/protocol";
import type { ClientMessage, Phase, RoomView } from "../../../shared/protocol";
import type { Log } from "../../log.server";
import type { Outgoing } from "../usecase/commands";

/**
 * 最後に書いた局面の要約。保存した局面と一緒に置き、休止から起きたあとの移り変わりも書けるようにする。
 * `host` は司会者のメンバー ID（いなければ null）。代わったかを比べるためだけに持ち、ログには書かない。
 */
export type RoomMark = { phase: Phase; demo: boolean; host: string | null };

/** 置いた要約の形。`host` を足す前に置いた要約にはないので、読むときに restoredMark で埋める。 */
export const StoredMarkSchema = v.object({
  phase: PhaseSchema,
  demo: v.boolean(),
  host: v.optional(v.nullable(v.string())),
});
export type StoredMark = v.InferOutput<typeof StoredMarkSchema>;

export const markOf = (view: RoomView): RoomMark => ({
  phase: view.phase,
  demo: view.demo !== null,
  host: view.hostId,
});

/**
 * 休止から起きたときの要約。置いてなければ戻した局面から作る。`host` のない要約（足す前に置いたもの）は、戻した局面の
 * 司会者で埋める（休んでいるあいだに司会者は代わらないので、起きたあとに代わったら書ける）。
 */
export function restoredMark(stored: StoredMark | undefined, view: RoomView): RoomMark {
  if (!stored) return markOf(view);
  return { ...stored, host: stored.host === undefined ? view.hostId : stored.host };
}

/** 全員に配る局面のうち、最後のもの（いちばん新しい局面）。配らないなら undefined。 */
export const sharedView = (out: readonly Outgoing[]): RoomView | undefined =>
  out.flatMap(({ to, message }) => (to === "all" && message.type === "room.snapshot" ? [message.view] : [])).at(-1);

/** 曲名を出してから開示の前まで。この間の回は、まだ開示していない次の曲。 */
const IN_ROUND: ReadonlySet<Phase> = new Set(["titleShown", "betting", "locked"]);

/** 移った先の局面と前の局面から、行の見出し。取り消し（undo）と、開示のあとの歌手の変更は `room phase changed`。 */
function messageOf(from: Phase, to: Phase): string {
  switch (to) {
    case "waiting":
      return from === "lobby" ? "game started" : "room phase changed";
    case "titleShown":
      return from === "betting" || from === "locked" ? "betting aborted" : "song title shown";
    case "betting":
      return "betting opened";
    case "locked":
      return from === "betting" ? "betting locked" : "room phase changed";
    case "revealed":
      return "round revealed";
    case "finished":
      return "game finished";
    case "lobby":
      return "game play again";
    case "closed":
      return "room closed";
  }
}

/** 見出しごとに足す数。設定と人数、賭けの数だけで、名前や ID は入れない。 */
function countersOf(message: string, view: RoomView): Record<string, number> {
  switch (message) {
    case "game started":
      return {
        teams: view.teams.length,
        members: view.members.length,
        songs: view.settings.songCount,
        betSeconds: view.settings.betSeconds,
        initialCoins: view.settings.initialCoins,
      };
    case "betting opened":
      return { betSeconds: view.settings.betSeconds };
    case "betting locked":
    case "round revealed":
      return { bets: view.bets.length };
    default:
      return {};
  }
}

/** 司会者の移り変わりの見出し。いなかったところに付いた、外れた、ほかの人に代わった。 */
function hostMessageOf(from: string | null, to: string | null): string {
  if (from === null) return "host claimed";
  return to === null ? "host released" : "host taken over";
}

/**
 * `before` から全員に配る局面 `view` へ移ったことを info で書く。局面が変わったら 1 行、デモを開いたか閉じたら 1 行、
 * 司会者が代わったら 1 行。項目は `phase`（移った先）、`from`（前の局面）、`round`（何曲目か）と、見出しごとの数だけ。
 */
export function logTransitions(log: Log, before: RoomMark, view: RoomView): void {
  const round = view.played + (IN_ROUND.has(view.phase) ? 1 : 0);
  const at = { phase: view.phase, round };
  const demoMoved = before.demo !== (view.demo !== null);
  // デモを閉じた行は局面が移った行の前に、開いた行は後に書く（デモからの開始は、デモを閉じてから局面が移る）
  if (demoMoved && before.demo) log.info("demo ended", at);
  if (view.phase !== before.phase) {
    const message = messageOf(before.phase, view.phase);
    log.info(message, { ...at, from: before.phase, ...countersOf(message, view) });
  }
  if (demoMoved && view.demo !== null) log.info("demo started", at);
  if (before.host !== view.hostId) log.info(hostMessageOf(before.host, view.hostId), at);
}

/**
 * `memberId` が送った `message` を断ったなら、その理由を debug で書く（検証だけで出る）。断ったかは、送った人だけへの返事で分かる:
 * 賭けの却下、司会者の操作の却下、ほかの人が司会者のときの `host.busy`、今の局面（送った人にだけ局面を返すのは、
 * 名前とチームの変更か司会者のオン・オフを、保存できずに断って表示を戻させるときだけ）。
 */
export function logRejection(log: Log, memberId: string, message: ClientMessage, out: readonly Outgoing[]): void {
  const reply = out.find(({ to }) => to !== "all" && to.memberId === memberId)?.message;
  if (reply?.type === "bet.rejected") {
    log.debug("room message rejected", { type: message.type, reason: reply.reason });
  } else if (reply?.type === "admin.rejected" && message.type === "admin") {
    log.debug("room message rejected", { type: message.type, action: message.action.kind, reason: reply.reason });
  } else if (reply?.type === "host.busy") {
    log.debug("room message rejected", { type: message.type, reason: "busy" });
  } else if (reply?.type === "room.snapshot") {
    log.debug("room message rejected", { type: message.type, reason: "invalid" });
  }
}
