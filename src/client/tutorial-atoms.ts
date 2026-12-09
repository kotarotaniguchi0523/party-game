/**
 * 遊び方のアニメの atom。開くか、見た印、部品の読み込みは Jotai の既定の store に置く（トップを離れて戻っても残る）。
 * 再生の状態は、アニメを開くたびに作る store（Tutorial の Provider）に置く。ルームの atom（atoms.ts）とは分け、トップが
 * ルームの atom を読み込まないようにする。使う側は `import * as atoms from "…/tutorial-atoms"` で読む。
 */
import { atom } from "jotai/vanilla";
import { atomWithLazy, atomWithRefresh, atomWithStorage, unwrap } from "jotai/vanilla/utils";
import { loadTutorial } from "../components/load-tutorial";
import { reducePlayback, startPlayback, TUTORIAL_SEEN_KEY, tutorialSeenStorage } from "./tutorial";
import type { PlaybackAction } from "./tutorial";

/**
 * 前の読み込みまでに見た（閉じた）印。読むまで（事前生成した HTML と、動き出した最初の描画）は見たことにして、自動で開かない。
 * トップが読み始めたら（onMount）置き場所の印に替わる。
 */
const tutorialStored = atomWithStorage(TUTORIAL_SEEN_KEY, true, tutorialSeenStorage);
/**
 * この画面のあいだ（ページを読み込み直すまで）は自動で開かない。トップを触った（している途中で画面を奪わない）とき。
 * 既定の store はトップを離れて戻っても残るので、戻っても開かない。
 */
const tutorialHeld = atom(false);
/** 見た（閉じた）ことがあるか、この画面では自動で開かないと決めた。 */
export const tutorialSeen = atom((get) => get(tutorialStored) || get(tutorialHeld));
/** トップを触った。この画面のあいだは、遊び方のアニメを自動で開かない（印は置かない）。 */
export const holdTutorial = atom(null, (_get, set) => set(tutorialHeld, true));
/** 遊び方の「アニメで見る」で開いた（開いたときから音を鳴らす）。 */
export const tutorialReplay = atom(false);
/**
 * 遊び方のアニメの部品。開くときに初めて読み（非同期の atom。画面は Suspense の中で読む）、読めなかったら null。
 * 読めなかったものは覚えておき、トップを離れて戻っても読みに行かない。「アニメで見る」を押し直したら読み直す。
 */
export const tutorialView = atomWithRefresh(async () => loadTutorial());
/** 読み終えた部品（読んでいるあいだは undefined、読めなかったら null）。 */
const tutorialViewLoaded = unwrap(tutorialView);
/** 遊び方のアニメを出す。初めての訪問で自動で開くか、「アニメで見る」で開いた。 */
export const tutorialOpen = atom((get) => get(tutorialReplay) || !get(tutorialSeen));
/** 「アニメで見る」で開こうとして、読めなかった（自動で開けなかったのは、黙ってやめる）。 */
export const tutorialUnavailable = atom((get) => get(tutorialReplay) && get(tutorialViewLoaded) === null);
/** 「アニメで見る」。前に読めなかった部品は読み直す（Transition の中で呼ぶと、読むあいだトップをそのまま見せる）。 */
export const replayTutorial = atom(null, (get, set) => {
  if (get(tutorialViewLoaded) === null) set(tutorialView);
  set(tutorialReplay, true);
});
/** 遊び方のアニメを閉じた（スキップ、最後の「はじめる」、Esc）。見た印を置く。 */
export const closeTutorial = atom(null, (_get, set) => {
  set(tutorialStored, true);
  set(tutorialReplay, false);
});

// ---- 再生（アニメを開くたびに作る store。Tutorial の Provider） ----

/** 再生の状態。最初に読んだとき（アニメを開いて最初の描画）から最初のコマを始める。 */
const playbackState = atomWithLazy(() => startPlayback(performance.now()));
/** 再生の状態。書くと reducePlayback で進める（コマへ飛ぶ、止める、時間が来た）。 */
export const playback = atom(
  (get) => get(playbackState),
  (get, set, action: PlaybackAction) => set(playbackState, reducePlayback(get(playbackState), action)),
);
/** 音を鳴らすか。「アニメで見る」で開いたときと、アニメの中のボタンを押したあと（iPhone は押した中でしか音を出せない）。 */
export const tutorialAudible = atom(false);
