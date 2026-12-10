/**
 * 遊び方のアニメの中の再生の atom。アニメを開くたびに作る store（Tutorial の FreshStore）に置き、開くたびに頭から始める。
 * トップの atom（tutorial-atoms.ts、deviceStore）とは分け、アニメの中からトップの atom を読み違えないようにする。
 *
 * 時間が来たら次のコマへ進めるタイマーもここに置く。画面が再生の状態を読んでいるあいだ（onMount から外すまで）だけ動かす。
 */
import { atom } from "jotai/vanilla";
import type { Getter, Setter } from "jotai/vanilla";
import { atomWithDefault } from "jotai/vanilla/utils";
import { prefersReducedMotion } from "./dom";
import { isEnded, isPaused, reducePlayback, remainingMs, startPlayback } from "./tutorial";
import type { Playback, PlaybackAction } from "./tutorial";

/** 時計、一度だけのタイマー、「動きを減らす」か。 */
export type PlaybackDevice = {
  now: () => number;
  wait: (ms: number, run: () => void) => () => void;
  still: () => boolean;
};

export const device = atom<PlaybackDevice>({
  now: () => performance.now(),
  wait: (ms, run) => {
    const id = setTimeout(run, ms);
    return () => clearTimeout(id);
  },
  still: prefersReducedMotion,
});

/**
 * 再生の状態。最初に読んだとき（アニメを開いて最初の描画）から最初のコマを始める。「動きを減らす」の端末では自動で進めない
 * （止めて開き、次へ・戻るでも止めたまま。「再生」を押せば進める）。描く前に止めておくので、動いている形が一瞬も出ない。
 */
const playbackState = atomWithDefault<Playback>((get) => {
  const { now: read, still } = get(device);
  const now = read();
  const start = startPlayback(now);
  return still() ? reducePlayback(start, { type: "hold", hold: "user", now }) : start;
});

/** 画面が再生の状態を読んでいるか。読んでいるあいだだけタイマーを置く。 */
const watching = atom(false);
/** 最後に置いたタイマーを止める関数（二度呼んでもよい）。 */
const timer = atom<(() => void) | null>(null);

/**
 * 最初のコマを、いま（`now`）から測り直す。開いた画面が出たとき（見た目を読み終えて描いたとき）に呼ぶ。頭から見せ直すので
 * はないので run は変えない（最初のコマを作り直さない）。
 */
export const startPlaybackAt = atom(null, (get, set, now: number) =>
  set(playbackState, { ...get(playbackState), since: now }),
);
/** 開いてからボタンかコマを押したか。 */
const touched = atom(false);
/** 次へ・戻るで移ったか。時間が来て進んだら外す。 */
const stepped = atom(false);

/**
 * いまのコマの残り時間が来たら次へ進めるタイマーを置き直す。止めたり、コマを移ったりしたら測り直す。
 * 最後のコマを見せ終えたら、そのまま置かない。
 */
function rearm(get: Getter, set: Setter): void {
  get(timer)?.();
  const now = get(playbackState);
  if (!get(watching) || isPaused(now) || isEnded(now)) return;
  const { now: read, wait } = get(device);
  const stop = wait(remainingMs(now, read()), () => {
    set(stepped, false);
    set(playbackState, reducePlayback(get(playbackState), { type: "elapse", step: now.step, now: read() }));
    rearm(get, set);
  });
  set(timer, () => stop);
}

/** 画面が再生の状態を読み始めた（画面に出た）、読み終えた。 */
type WatchAction = { type: "watch" } | { type: "unwatch" };

/** 再生の状態。書くと reducePlayback で進め（コマへ飛ぶ、止める、時間が来た）、次へ進めるタイマーを置き直す。 */
export const playback = atom(
  (get) => get(playbackState),
  (get, set, action: PlaybackAction | WatchAction) => {
    if (action.type === "watch") {
      set(watching, true);
      set(startPlaybackAt, get(device).now());
    } else if (action.type === "unwatch") {
      set(watching, false);
    } else {
      set(playbackState, reducePlayback(get(playbackState), action));
    }
    rearm(get, set);
  },
);
/**
 * 最初のコマを、画面に出たときから測り直す。初めの描画は、見た目（tutorial.css）を読み終えるまで画面に出ない（React が
 * 読み終えてから出す）ので、画面に出て読み始めたときの時刻にする。頭から見せ直すのではないので、最初のコマは作り直さない。
 */
playback.onMount = (dispatch) => {
  dispatch({ type: "watch" });
  return () => dispatch({ type: "unwatch" });
};

/** 音を鳴らすか。「アニメで見る」で開いたときと、アニメの中のボタンを押したあと（iPhone は押した中でしか音を出せない）。 */
export const tutorialAudible = atom(false);

/**
 * いまのコマを読み上げるか。自動で進むたびに読み上げると、読んでいる途中に割り込むので、ボタンで止めたとき（開いてから
 * ボタンを押したあと）と、次へ・戻るで移ったときと、見終えたときだけ読み上げる（時間が来て進んだら、また読み上げない）。
 * 開いたときのコマは、ダイアログの説明（見える説明）として読み上げる。
 */
export const spoken = atom((get) => {
  const now = get(playbackState);
  return (get(touched) && now.holds.includes("user")) || isEnded(now) || get(stepped);
});

/** ボタンかコマを押した。そこから音を鳴らせる（iPhone は押した中でしか音を出せない）。 */
export const press = atom(null, (_get, set) => {
  set(tutorialAudible, true);
  set(touched, true);
});

/**
 * `step` のコマへ飛ぶ（次へ、戻る）。飛ぶと止めるボタンの止め方は外れるので、「動きを減らす」の端末（`still`）でボタンで
 * 止めていたら止め直す（マウスが乗っているだけで止まっているのは止め直さない。離せば、再生を押したとおりに進む）。
 */
export const goTo = atom(null, (get, set, { step, still }: { step: number; still: boolean }) => {
  set(press);
  set(stepped, true);
  const heldByUser = get(playbackState).holds.includes("user");
  const now = get(device).now();
  set(playback, { type: "go", step, now });
  if (still && heldByUser) set(playback, { type: "hold", hold: "user", now });
});
