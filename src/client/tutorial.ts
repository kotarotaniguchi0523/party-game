/**
 * 遊び方のアニメ（src/components/Tutorial.tsx）の、コマの並びと再生の進み方と、見たことの印。
 * 再生の状態は時刻を受け取る純粋な関数で進め（タイマーは画面が持つ）、止めているあいだは残り時間を減らさない。
 */

/** コマの名前。画面の作り物（Tutorial.tsx）と styles（tutorial.css）が、コマごとの絵を選ぶのに使う。 */
export type TutorialScene = "lobby" | "title" | "bet" | "reveal" | "final";

/** 1コマ。`ms` はそのコマを見せる長さで、過ぎたら次のコマへ進む。説明の文は画面（Tutorial.tsx）が持つ。 */
export type TutorialStep = { scene: TutorialScene; ms: number };

/**
 * コマの並び。トップの「遊び方」の文（src/routes/index.tsx）と同じ順に、本物の画面の作り物で見せる。
 * 長さは、作り物の動き（tutorial.css の `--at`）が終わって一息つけるだけ取る。動きを足したら、ここも合わせる。
 */
export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  { scene: "lobby", ms: 6000 },
  { scene: "title", ms: 6000 },
  { scene: "bet", ms: 7000 },
  { scene: "reveal", ms: 7000 },
  { scene: "final", ms: 6000 },
];

/** 再生を止めている理由。一時停止のボタンかコマのタップ（user）と、マウスが乗っているあいだ（hover）。 */
type Hold = "user" | "hover";

/**
 * 再生の状態。`played` は、いまのコマを `since`（最後に動き出した時刻）より前に再生し終えた長さ（ms）。
 * `holds` が1つでもあれば止まっていて、`since` は使わない。最後のコマを見せ終えたあと（`played` がそのコマの長さに達したあと）は、
 * 終わったか（isEnded）と残り時間（remainingMs）は `since` によらない。
 * `run` はコマを頭から見せるたびに増える番号。同じコマへ飛び直したときも、画面はこれで作り物の動きを頭から見せ直す。
 */
export type Playback = { step: number; holds: readonly Hold[]; played: number; since: number; run: number };

/** 再生の操作。`now` は操作した時刻（ms。performance.now() など、同じ時計で測る）。 */
export type PlaybackAction =
  /** コマへ飛ぶ（次へ、戻る）。並びの外は、端のコマに収める。一時停止していても、飛んだ先は頭から再生する */
  | { type: "go"; step: number; now: number }
  /** 止める理由を足す、外す */
  | { type: "hold" | "release"; hold: Hold; now: number }
  /**
   * 一時停止・再生のボタンか、コマのタップ。止まっていれば（マウスが乗っているからでも）どの理由も外して動かし、
   * 動いていれば `user` で止める。理由ごとに入れ替えると、マウスが乗って止まっているところで押しても何も変わらず、
   * 離れても止まったままになる
   */
  | { type: "tap"; now: number }
  /**
   * `step` のコマの時間が来た（画面のタイマー）。次のコマへ進み、最後のコマならそこで終わりの形に止める。
   * 同じときに次へや止める操作が先に入っていたら（もうそのコマでない、止まっている）、古いタイマーなので何もしない
   */
  | { type: "elapse"; step: number; now: number };

const LAST = TUTORIAL_STEPS.length - 1;

/** 最初のコマから再生を始める。 */
export const startPlayback = (now: number): Playback => ({ step: 0, holds: [], played: 0, since: now, run: 0 });

export const isPaused = ({ holds }: Playback): boolean => holds.length > 0;

export const isLastStep = ({ step }: Playback): boolean => step === LAST;

/** 最後のコマを見せ終えた（そこで止まっている）。 */
export const isEnded = (playback: Playback): boolean =>
  isLastStep(playback) && playback.played >= TUTORIAL_STEPS[LAST]!.ms;

/** いまのコマの残り時間（ms）。止めているあいだは減らない。最後のコマを見せ終えたら 0。 */
export function remainingMs(playback: Playback, now: number): number {
  const running = isPaused(playback) ? 0 : now - playback.since;
  return Math.max(0, TUTORIAL_STEPS[playback.step]!.ms - playback.played - running);
}

/** 止める理由を入れ替える。止まり始めるときはそこまでの再生を `played` に足し、動き出すときは `since` を置き直す。 */
function withHolds(playback: Playback, holds: readonly Hold[], now: number): Playback {
  const wasPaused = isPaused(playback);
  const played = wasPaused ? playback.played : playback.played + now - playback.since;
  return { ...playback, holds, played, since: now };
}

export function reducePlayback(playback: Playback, action: PlaybackAction): Playback {
  const { holds } = playback;
  switch (action.type) {
    case "go":
      return {
        step: Math.min(LAST, Math.max(0, action.step)),
        holds: holds.filter((each) => each !== "user"),
        played: 0,
        since: action.now,
        run: playback.run + 1,
      };
    case "hold":
      return holds.includes(action.hold) ? playback : withHolds(playback, [...holds, action.hold], action.now);
    case "release":
      return withHolds(
        playback,
        holds.filter((each) => each !== action.hold),
        action.now,
      );
    case "tap":
      return withHolds(playback, isPaused(playback) ? [] : ["user"], action.now);
    case "elapse":
      if (action.step !== playback.step || isPaused(playback)) return playback;
      if (isLastStep(playback)) return { ...playback, played: TUTORIAL_STEPS[LAST]!.ms };
      return reducePlayback(playback, { type: "go", step: playback.step + 1, now: action.now });
  }
}

/** 見たことの印を置く場所（localStorage）。形を変えたら版を上げ、もう一度見せる。 */
export const TUTORIAL_SEEN_KEY = "party-game:tutorial-seen:v1";

/**
 * 見たことの印。トップが useSyncExternalStore で読む。atom は src/client/atoms.ts で作り、ルームごとの store（Room の
 * Provider）で使う決まりで、トップはその外にある。Jotai の既定の store を使うと store が2つになるので、atom にはせず、
 * localStorage を読み書きする関数（src/client/pass.ts の参加証と同じ）に、読んでいる画面への知らせを足して持つ。
 */
export type SeenFlag = {
  /** 見た（閉じた）ことがあるか、この画面では出さないと決めた。最初の訪問では false で、トップが自動で開く。 */
  hasSeen: () => boolean;
  /** 見た印を置き、読んでいる画面に知らせる。 */
  markSeen: () => void;
  /** 印は置かずに、この画面のあいだ（ページを読み込み直すまで）は見たことにし、読んでいる画面に知らせる。 */
  skipThisPage: () => void;
  /** 印が変わったら `listener` を呼ぶ。返す関数でやめる。 */
  subscribe: (listener: () => void) => () => void;
};

/**
 * `key` に置く、見たことの印を作る。保存を切っている端末では localStorage に触るだけで例外になるので、
 * 閉じたことは手元にも持ち、その画面のあいだは出し直さない（次に開いたときは、もう一度出る）。
 * 手元の印はトップを離れて戻っても残るので、トップが自動で開くのをやめたこと（skipThisPage）もここに持つ。
 */
export function createSeenFlag(key: string): SeenFlag {
  let closed = false;
  const listeners = new Set<() => void>();
  // 閉じたあとにもう一度閉じても（トップは打つたびに skipThisPage を呼ぶ）、印は変わらないので知らせない
  const close = () => {
    if (closed) return;
    closed = true;
    for (const listener of listeners) listener();
  };
  return {
    hasSeen: () => {
      if (closed) return true;
      try {
        return localStorage.getItem(key) !== null;
      } catch {
        return false;
      }
    },
    markSeen: () => {
      try {
        localStorage.setItem(key, "1");
      } catch {
        // 手元の印だけで足りる
      }
      close();
    },
    skipThisPage: close,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const tutorialSeen: SeenFlag = createSeenFlag(TUTORIAL_SEEN_KEY);
