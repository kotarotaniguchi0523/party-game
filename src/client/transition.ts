/**
 * ルームの中の画面の切り替え（View Transitions）。サーバーから届いた局面が前と違うときだけ、その局面を
 * React の Transition として入れ、移り変わりの種類（transition type）を付ける。画面の側は <ViewTransition> で
 * 動く範囲と名前を決め（Room.tsx ほか）、動き方は styles の :active-view-transition-type(...) で決める。
 *
 * 賭けや残高だけが変わった局面、つないだ直後の最初の局面、画面を隠しているあいだ、動きを減らす設定のときは
 * Transition にせず、そのまま入れる。Transition は急ぎの更新（タップ、残り時間）を待たせない。
 */
import { addTransitionType, startTransition } from "react";
import type { DemoView, Phase } from "../shared/protocol";
import { prefersReducedMotion } from "./effects/flight";

type Stage = Phase | DemoView["phase"];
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
const isDemo = (stage: Stage): stage is DemoView["phase"] => stage === "practicing" || stage === "practiceRevealed";

/** 局面の移り変わりの種類。局面が変わらなければ null。 */
export function stageChange(before: Stage | undefined, after: Stage): StageChange | null {
  if (before === undefined || before === after) return null;
  if (after === "practiceRevealed") return "reveal";
  // デモに入るのは進む、出るのと、デモのやり直しは戻る
  if (isDemo(before) || isDemo(after)) return isDemo(after) && !isDemo(before) ? "stage-forward" : "stage-back";
  if (after === "revealed") return "reveal";
  if (after === "finished") return "final";
  // 結果から次の曲へは進む。ほかで前の局面へ移るのは、取り消し、中断、もう一度遊ぶ
  if (before === "revealed" && after === "titleShown") return "stage-forward";
  return ORDER[after] > ORDER[before] ? "stage-forward" : "stage-back";
}

/** `update`（局面を store に入れる）を、`change` が付いていれば画面の切り替えにして流す。 */
export function showChange(change: StageChange | null, update: () => void) {
  if (change === null || document.visibilityState !== "visible" || prefersReducedMotion()) return update();
  startTransition(() => {
    addTransitionType(change);
    update();
  });
}
