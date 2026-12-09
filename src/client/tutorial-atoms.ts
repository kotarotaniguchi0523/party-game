/**
 * トップの遊び方のアニメの atom（開くか、見た印、部品の読み込み）。Jotai の既定の store に置く。
 * ルームの atom（atoms.ts）とは分け、トップがルームの atom を読み込まないようにする。アニメの中の再生は
 * tutorial-playback-atoms.ts（アニメを開くたびに作る store）。使う側は `import * as atoms from "…/tutorial-atoms"` で読む。
 */
import { atom } from "jotai/vanilla";
import { atomWithRefresh, atomWithStorage, unwrap } from "jotai/vanilla/utils";
import { loadTutorial } from "../components/load-tutorial";
import { TUTORIAL_SEEN_KEY, tutorialSeenStorage } from "./tutorial";

/**
 * 前の読み込みまでに見た（閉じた）印。読むまで（事前生成した HTML と、動き出した最初の描画）は見たことにして、自動で開かない。
 * トップが読み始めたら（onMount）置き場所の印に替わる。
 */
const tutorialStored = atomWithStorage(TUTORIAL_SEEN_KEY, true, tutorialSeenStorage);
/**
 * この画面のあいだ（ページを読み込み直すまで）は自動で開かない。閉じた、トップを触った（している途中で画面を奪わない）とき。
 * 既定の store はトップを離れて戻っても残るので、戻っても開かない（印は戻るたびに置き場所から読み直すので、保存を切った
 * 端末で閉じたことはこちらで覚える）。
 */
const tutorialHeld = atom(false);
/** 見た（閉じた）ことがあるか、この画面では自動で開かないと決めた。 */
export const tutorialSeen = atom((get) => get(tutorialStored) || get(tutorialHeld));
/** トップを触った。この画面のあいだは、遊び方のアニメを自動で開かない（印は置かない）。 */
export const holdTutorial = atom(null, (_get, set) => set(tutorialHeld, true));
/** 遊び方の「アニメで見る」で開いた（開いたときから音を鳴らす）。トップを離れたら下ろす（戻っても開き直さない）。 */
export const tutorialReplay = atom(false);
tutorialReplay.onMount = (set) => () => set(false);
/** 部品を読む関数（本物は loadTutorial）。テストは読めたときと読めなかったときの偽物に替える。 */
export const tutorialLoader = atom({ load: loadTutorial });
/**
 * 遊び方のアニメの部品。開くときに初めて読み（非同期の atom。画面は Suspense の中で読む）、読めなかったら null。
 * 読めなかったものは覚えておき、トップを離れて戻っても読みに行かない。「アニメで見る」を押し直したら読み直す。
 */
export const tutorialView = atomWithRefresh(async (get) => get(tutorialLoader).load());
/** 読み終えた部品（読んでいるあいだは undefined、読めなかったら null）。 */
const tutorialViewLoaded = unwrap(tutorialView);
/** 遊び方のアニメを出す。初めての訪問で自動で開くか、「アニメで見る」で開いた。 */
export const tutorialOpen = atom((get) => get(tutorialReplay) || !get(tutorialSeen));
/** 読めなかったと知らせたのを消した読み込み（押し直したとき。読み直すあいだは知らせを出さない）。 */
const dismissedView = atom<Promise<unknown> | null>(null);
/**
 * 「アニメで見る」で開こうとして、読めなかった（自動で開けなかったのは、黙ってやめる）。押し直したら（読み直すあいだ）消し、
 * また読めなかったら出し直す（読み上げ直す）。
 */
export const tutorialUnavailable = atom(
  (get) => get(tutorialReplay) && get(tutorialViewLoaded) === null && get(dismissedView) !== get(tutorialView),
);
/**
 * 「アニメで見る」を押した。読めなかった知らせはすぐ消す（Transition の外で呼ぶ。中で呼ぶと、読み直すあいだ前の画面のまま
 * 知らせが残る）。
 */
export const dismissTutorialFailure = atom(null, (get, set) => set(dismissedView, get(tutorialView)));
/** 「アニメで見る」。前に読めなかった部品は読み直す（Transition の中で呼ぶと、読むあいだトップをそのまま見せる）。 */
export const replayTutorial = atom(null, (get, set) => {
  if (get(tutorialViewLoaded) === null) set(tutorialView);
  set(tutorialReplay, true);
});
/** 遊び方のアニメを閉じた（スキップ、最後の「はじめる」、Esc）。見た印を置く。 */
export const closeTutorial = atom(null, (_get, set) => {
  set(tutorialStored, true);
  set(tutorialHeld, true);
  set(tutorialReplay, false);
});
