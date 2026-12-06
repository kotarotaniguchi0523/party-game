/**
 * ルームの中の画面の切り替え（View Transitions）の種類。サーバーから届いた局面が前と違うときだけ、移り変わりの種類
 * （transition type）を決める。局面を React の Transition として入れるのは session.ts の showChange。画面の側は
 * <ViewTransition> で動く範囲と名前を決め（Room.tsx ほか）、動き方は styles の :active-view-transition-type(...) で決める。
 *
 * 賭けや残高だけが変わった局面と、つないだ直後の最初の局面は、切り替えにしない（null）。
 */
import { isDemoStage } from "../shared/protocol";
import type { Phase, Stage } from "../shared/protocol";

export type StageChange = "stage-forward" | "stage-back" | "reveal" | "final";

const ORDER: Record<Phase, number> = {
  lobby: 0,
  waiting: 1,
  titleShown: 2,
  betting: 3,
  locked: 4,
  revealed: 5,
  finished: 6,
  closed: 7,
};

/** 局面の移り変わりの種類。局面が変わらなければ null。 */
export function stageChange(before: Stage | undefined, after: Stage): StageChange | null {
  if (before === undefined || before === after) return null;
  if (after === "practiceRevealed") return "reveal";
  // デモに入るのは進む、出るのと、デモのやり直しは戻る
  if (isDemoStage(before) || isDemoStage(after)) {
    return isDemoStage(after) && !isDemoStage(before) ? "stage-forward" : "stage-back";
  }
  if (after === "revealed") return "reveal";
  if (after === "finished") return "final";
  // 結果から次の曲へは進む。ほかで前の局面へ移るのは、取り消し、中断、もう一度遊ぶ
  if (before === "revealed" && after === "titleShown") return "stage-forward";
  return ORDER[after] > ORDER[before] ? "stage-forward" : "stage-back";
}
