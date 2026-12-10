/**
 * トップの atom（遊び方のアニメを開くか、見た印、部品の読み込みと、部屋番号の欄）。Jotai の既定の store に置く。
 * ルームの atom（atoms.ts）とは分け、トップがルームの atom を読み込まないようにする。アニメの中の再生は
 * tutorial-playback-atoms.ts（アニメを開くたびに作る store）。
 */
import type { ComponentType } from "react";
import { atom } from "jotai/vanilla";
import { atomWithLazy, atomWithStorage, unwrap } from "jotai/vanilla/utils";
import { TUTORIAL_SEEN_KEY, tutorialSeenStorage } from "./tutorial";
import type { TutorialProps } from "./tutorial";
import { HOME_CODE_FIELD, typeRoomCode } from "./room-url";
import type { RoomCode } from "./room-url";
import { showField, touchedBeforeStart } from "./dom";

/** トップのページ（本物は dom.ts）。 */
export type HomePage = { touched: () => { typed: string; focused: boolean }; showCode: (code: string) => void };
export const homePage = atom<HomePage>({
  touched: () => touchedBeforeStart(HOME_CODE_FIELD),
  showCode: (code) => showField(HOME_CODE_FIELD, code),
});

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
/** tutorialHeld。動き出す前にトップを触っていたら、読み始めたときに触ったことにする。 */
const tutorialHeldAtStart = atom(
  (get) => get(tutorialHeld),
  (get, set) => {
    const { typed, focused } = get(homePage).touched();
    if (typed !== "" || focused) set(tutorialHeld, true);
  },
);
tutorialHeldAtStart.onMount = (start) => start();
/** 見た（閉じた）ことがあるか、この画面では自動で開かないと決めた。 */
export const tutorialSeen = atom((get) => get(tutorialStored) || get(tutorialHeldAtStart));
/** トップを触った。この画面のあいだは、遊び方のアニメを自動で開かない（印は置かない）。 */
export const holdTutorial = atom(null, (_get, set) => set(tutorialHeld, true));
/** 遊び方の「アニメで見る」で開いた（開いたときから音を鳴らす）。トップを離れたら下ろす（戻っても開き直さない）。 */
export const tutorialReplay = atom(false);
tutorialReplay.onMount = (set) => () => set(false);
/** 遊び方のアニメの部品（読めなかったら null）。 */
type TutorialComponent = ComponentType<TutorialProps> | null;
/**
 * 部品を読む関数。トップが本物（src/components/load-tutorial.ts の loadTutorial）を入れる（この層から部品を読み込まない）。
 * テストは読めたときと読めなかったときの偽物を入れる。入れる前（null）に開いたら読めなかったことにし、入れたら読み直す。
 */
export const tutorialLoader = atom<{ load: () => Promise<TutorialComponent> } | null>(null);
/** 何回目の読み込みか（読み直すたびに新しい印に替える。印は store ごとに作る）。 */
const loadRound = atomWithLazy<object>(() => ({}));
/** 読み終えて、読めなかった回。押し直したときに読み直すかを、その場で決めるために覚える。 */
const failedRounds = new WeakSet<object>();
/**
 * 遊び方のアニメの部品。開くときに初めて読み（非同期の atom。画面は Suspense の中で読む）、読めなかったら null。
 * 読む関数が入る前に読んだときも読めなかったことにする（tutorialLoader）。読めなかったものは覚えておき、トップを離れて
 * 戻っても読みに行かない。「アニメで見る」を押し直したら読み直す。
 */
export const tutorialView = atom(async (get) => {
  const loader = get(tutorialLoader);
  const round = get(loadRound);
  const view = loader ? await loader.load() : null;
  // 読めたら、読めなかった印を外す（押し直しても読み直さない）。読むあいだに読む関数が替わったら、古い読み込みの結果では
  // 印を付け外ししない（新しい読み込みが決める）
  if (get(tutorialLoader) !== loader) return view;
  if (view === null) failedRounds.add(round);
  else failedRounds.delete(round);
  return view;
});
/** 読み終えた部品（読んでいるあいだは undefined、読めなかったら null）。読み終えたら、読んでいる画面に知らせる。 */
const tutorialViewLoaded = unwrap(tutorialView);
/**
 * 遊び方のアニメを出す。初めての訪問で自動で開くか、「アニメで見る」で開いた。自動で開こうとして読めなかったときは、開いた
 * まま何も出さない（読めなかった部品を覚えているので、この画面ではもう読みに行かない）。
 */
export const tutorialOpen = atom((get) => get(tutorialReplay) || !get(tutorialSeen));
/** 読めなかったと知らせたあと、押し直して消した読み込み（読み直すあいだは知らせを出さない）。 */
const dismissedRound = atom<object | null>(null);
/**
 * 「アニメで見る」で開こうとして、読めなかった（自動で開けなかったのは、黙ってやめる）。押し直したら（読み直すあいだ）消し、
 * また読めなかったら出し直す（読み上げ直す）。
 */
export const tutorialUnavailable = atom(
  (get) => get(tutorialReplay) && get(tutorialViewLoaded) === null && get(dismissedRound) !== get(loadRound),
);
/**
 * 「アニメで見る」を押した。出している読めなかった知らせをすぐ消す（Transition の外で呼ぶ。中で呼ぶと、読み直すあいだ前の
 * 画面のまま知らせが残る）。知らせを出していなければ何もしない（まだ読んでいない部品を、ここで読み始めない）。
 */
export const dismissTutorialFailure = atom(null, (get, set) => {
  if (get(tutorialUnavailable)) set(dismissedRound, get(loadRound));
});
/**
 * 「アニメで見る」。前に読めなかった部品は読み直し、読んでいるあいだは読み直さない（Transition の中で呼ぶと、読むあいだ
 * トップをそのまま見せる）。
 */
export const replayTutorial = atom(null, (get, set) => {
  if (failedRounds.has(get(loadRound))) set(loadRound, {});
  set(tutorialReplay, true);
});
/** 遊び方のアニメを閉じた（スキップ、最後の「はじめる」、Esc）。見た印を置く。 */
export const closeTutorial = atom(null, (_get, set) => {
  set(tutorialStored, true);
  set(tutorialHeld, true);
  set(tutorialReplay, false);
});

/** ルームを先にのぞく。 */
export const roomPreloader = atom<{ preload: (code: RoomCode) => void } | null>(null);
/** トップの部屋番号の欄の値（数字だけ、4桁まで）。 */
const homeCodeValue = atom("");
/** homeCodeValue。動き出す前に欄に打った番号を、読み始めたときに拾って欄もそろえ、離れたら空に戻す。 */
const homeCodeShown = atom(
  (get) => get(homeCodeValue),
  (get, set, at: "start" | "leave") => {
    if (at === "leave") {
      set(homeCodeValue, "");
      return;
    }
    const page = get(homePage);
    const { typed } = page.touched();
    if (typed !== "") set(tutorialHeld, true);
    const { value, preload } = typeRoomCode(get(homeCodeValue), typed);
    set(homeCodeValue, value);
    page.showCode(value);
    if (preload !== null) get(roomPreloader)?.preload(preload);
  },
);
homeCodeShown.onMount = (at) => {
  at("start");
  return () => at("leave");
};
/**
 * トップの部屋番号の欄。書くと打った文字を欄の値にし（room-url.ts の typeRoomCode）、4桁そろったらのぞいて番号を返す。
 */
export const homeCode = atom(
  (get) => get(homeCodeShown),
  (get, set, input: string): RoomCode | null => {
    const { value, preload } = typeRoomCode(get(homeCodeValue), input);
    set(homeCodeValue, value);
    if (preload !== null) get(roomPreloader)?.preload(preload);
    return preload;
  },
);
