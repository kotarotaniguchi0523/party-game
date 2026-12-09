/**
 * 遊び方のアニメの中の再生の atom。アニメを開くたびに作る store（Tutorial の Provider）に置き、開くたびに頭から始める。
 * トップの atom（tutorial-atoms.ts、既定の store）とは分け、アニメの中から既定の store の atom を読み違えないようにする。
 * 使う側は `import * as atoms from "…/tutorial-playback-atoms"` で読む。
 */
import { atom } from "jotai/vanilla";
import { atomWithLazy } from "jotai/vanilla/utils";
import { reducePlayback, startPlayback } from "./tutorial";
import type { PlaybackAction } from "./tutorial";

/** 再生の状態。最初に読んだとき（アニメを開いて最初の描画）から最初のコマを始める。 */
const playbackState = atomWithLazy(() => startPlayback(performance.now()));
/** 再生の状態。書くと reducePlayback で進める（コマへ飛ぶ、止める、時間が来た）。 */
export const playback = atom(
  (get) => get(playbackState),
  (get, set, action: PlaybackAction) => set(playbackState, reducePlayback(get(playbackState), action)),
);
/**
 * 最初のコマを、いま（`now`）から測り直す。開いた画面が出たとき（見た目を読み終えて描いたとき）に呼ぶ。頭から見せ直すのでは
 * ないので run は変えない（最初のコマを作り直さない）。
 */
export const startPlaybackAt = atom(null, (get, set, now: number) =>
  set(playbackState, { ...get(playbackState), since: now }),
);
/** 音を鳴らすか。「アニメで見る」で開いたときと、アニメの中のボタンを押したあと（iPhone は押した中でしか音を出せない）。 */
export const tutorialAudible = atom(false);
