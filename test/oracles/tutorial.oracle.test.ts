/**
 * 遊び方のアニメの再生（`reducePlayback` と、それを読む `remainingMs`、`isEnded` など）と、見たことの印（`atoms.tutorialSeen`）の
 * オラクル。時刻つきの操作の並びを本物の reducePlayback に流し、どの操作のあとも、いまのコマ、止まっているか、残り時間、
 * 見せ終えたかが、経った時間から数えたモデルと合うことを確かめる。印は、置き場所（localStorage）が使えるか、前の読み込みで
 * 置いたかを混ぜた操作の並びで確かめる。持ち主は `src/client/tutorial.ts`。
 *
 * ```ts
 * remainingMs(startPlayback(t), t) // → 最初のコマ（lobby）の長さ
 * reducePlayback(p, { type: "elapse", step: p.step, now }) // → 次のコマを頭から。最後のコマなら、そこで見せ終えて残り 0
 * reducePlayback(p, { type: "elapse", step: old, now }) // → 何も変えない（もうそのコマでないか、止まっている）
 * remainingMs(p, now) // → コマの長さ - 動いていたあいだの時間（止めていたあいだは数えない。0 より下にならない）
 * store.get(atoms.tutorialSeen) // → この読み込みで閉じたか触ったか、前の読み込みで印を置いた（保存を切った端末でも投げない）
 * ```
 *
 * 間違えやすいのは、止めているあいだに画面のタイマーが来たときだ。タイマーは止める前の残り時間で仕掛けてあるので、止めた
 * あとに「時間が来た」が届く。それで次のコマへ進めると、止めたはずのコマが飛ぶ。止まっているか、もう別のコマなら、届いた
 * 「時間が来た」は古いタイマーとして捨て、止めていた分はあとで再生する。
 *
 * 動く部分は3つある。コマ（いまの番号と、頭から見せ直すたびに増える番号 run）、止める理由（一時停止のボタンかタップの user と、
 * マウスが乗っている hover の集まり。1つでもあれば止まる）、再生した時間（動いていたあいだだけ増える）。印は、置き場所の印と、
 * その画面のあいだの閉じた印と、知らせる相手の3つ。
 *
 * 法則（tutorial.ts の説明、docs/screens.md の遊び方のアニメ、トップの「遊び方」の文の順から）:
 * - コマの並び: lobby、title、bet、reveal、final の順で、どのコマも 5 秒より長い。長さは 6、6、7、7、6 秒（TUTORIAL_STEPS）で、
 *   進み方の残り時間はこの長さで数える。
 * - 進み方: どの操作のあとも、コマ、止める理由（重なりなく）、残り時間（いまと、操作のないまま時間が経ったあと）がモデルと同じ。
 *   飛ぶ（go）と並びの端に収めて頭から見せ、user の理由を外す（hover は残す）。時間が来た（elapse）は、いまのコマで動いている
 *   ときだけ次のコマへ進め、最後のコマならそこで見せ終える。タップは、止まっていればどの理由も外し、動いていれば user で止める。
 * - 見せ終える: 最後のコマで時間が来たあと、別のコマへ飛ぶまでは見せ終えている。最後のコマでないか、最後のコマで再生した時間が
 *   まだその長さに届かなければ、見せ終えていない。頭から見せ直すたびに run は増え、ほかの操作では変わらない。
 * - 見たことの印: どの操作のあとも、atoms.tutorialSeen は「この画面で閉じた（closeTutorial）か触った（holdTutorial）か、
 *   置き場所にこの印がある」と同じ（保存を切った端末では置き場所を読めないので、印はないとみなす）。読み始める前（事前生成）は
 *   見たことにする。閉じると置き場所に印を置く（置き場所が使えなければ置かない）。見たかどうかが変わったときだけ、聞いている
 *   相手（やめた相手を除く）に1回ずつ知らせる。トップを離れて戻っても、この画面で閉じたか触ったかは残る。どの操作も投げない。印は、アプリの名前の下の TUTORIAL_SEEN_KEY に置く。
 *
 * オラクルの見方: モデルは、操作のたびに、そのときまで動いていた時間を足していく（本物は動き出した時刻を持つ）。最後のコマで
 * 時間が来ていないのに再生した時間が長さに届いたとき（タイマーより先にほかの操作が届いた）は、見せ終えたかどうかを決めていない
 * ので、どちらも許す。run は値ではなく、増えたか変わらないかを見る。印は、置き場所を偽物（test/fakes.ts の FakeStorage）にして、
 * 1つの置き場所を「読み込み直し」で作り直す store（トップを開いたように、読み始めて見張る）のあいだで持ち越す。
 *
 * 限界: 時刻は整数の ms で、前の操作より戻らない（画面は performance.now() を渡す）。タイマーの仕掛け方と、コマの絵は画面
 * （Tutorial.tsx、e2e）で確かめる。印の値の中身は判定しない（印があるかだけ）。
 */
import { guarded } from "./crash";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import * as fc from "fast-check";
import { createStore } from "jotai/vanilla";
import type { Store } from "jotai/vanilla";
import type { Playback, PlaybackAction, TutorialStep } from "../../src/client/tutorial";
import type * as tutorialAtoms from "../../src/client/tutorial-atoms";
import { fakeHomeDocument, FakeStorage, withLocalStorage } from "../fakes";

/** コマの並びと長さ（tutorial.ts の TUTORIAL_STEPS の決めごと。作り物の動き（tutorial.css の --at）が終わって一息つける長さ）。 */
const STEPS: readonly TutorialStep[] = [
  { scene: "lobby", ms: 6000 },
  { scene: "title", ms: 6000 },
  { scene: "bet", ms: 7000 },
  { scene: "reveal", ms: 7000 },
  { scene: "final", ms: 6000 },
];
const LAST = STEPS.length - 1;
/** 1コマを読み終えるのに要る長さ（これより長く見せる）。 */
const READABLE_MS = 5000;
/** 端末に置くもの（参加証の pass.ts と同じ）の名前の頭。 */
const APP_PREFIX = "party-game:";
/** 計算の量の法則（work bound）: 同じ履歴で、本物より多く計算しない。 */
const WORK = { ratio: 1 };
/** 本物。読み込みで投げた例外も観察にするため、駆動の中で読み込む。 */
const production = async () => import("../../src/client/tutorial");

const authority =
  "src/client/tutorial.ts の説明（Playback、PlaybackAction、tutorialSeenStorage）、src/client/tutorial-atoms.ts の tutorialSeen、docs/screens.md の遊び方のアニメ、トップの「遊び方」の文の順";

// ==== 再生 ====

// ---- Arrange: 時刻つきの操作の並び ----

type Hold = "user" | "hover";
/** 1つの操作。`wait` は前の操作からの ms、`later` は操作のあと何も起きずに経つ ms（そのときの残り時間も見る）。 */
type MoveKind =
  | { type: "go"; step: number }
  | { type: "hold" | "release"; hold: Hold }
  | { type: "tap" }
  /** `step` が null なら、いまのコマの時間が来た（画面のタイマー）。番号なら、そのコマのために仕掛けたタイマー */
  | { type: "elapse"; step: number | null };
type Move = MoveKind & { wait: number; later: number };
type PlayHistory = { start: number; moves: Move[] };

const timing = { wait: fc.integer({ min: 0, max: 8000 }), later: fc.integer({ min: 0, max: 8000 }) };
const moveArb: fc.Arbitrary<Move> = fc.oneof(
  // 並びの外（-2、LAST + 2）にも飛ぶ
  fc.record({ type: fc.constant("go" as const), step: fc.integer({ min: -2, max: LAST + 2 }), ...timing }),
  fc.record({
    type: fc.constantFrom("hold" as const, "release" as const),
    hold: fc.constantFrom<Hold>("user", "hover"),
    ...timing,
  }),
  fc.record({ type: fc.constant("tap" as const), ...timing }),
  // いまのコマのタイマーを多めに引き、最後のコマまで進む履歴を作る
  { arbitrary: fc.record({ type: fc.constant("elapse" as const), step: fc.constant(null), ...timing }), weight: 3 },
  fc.record({ type: fc.constant("elapse" as const), step: fc.integer({ min: 0, max: LAST }), ...timing }),
);
/** 1つの履歴の操作の数の上限（作った履歴も、頭に足した分を含めてここまで）。 */
const MAX_MOVES = 24;
const playArb = fc.record({
  start: fc.integer({ min: 0, max: 1_000_000 }),
  moves: fc.array(moveArb, { maxLength: MAX_MOVES }),
});

const move = (kind: MoveKind, wait = 1000): Move => ({ ...kind, wait, later: 500 });
/** いまのコマの時間が来るたびに進め、最後のコマまで見せる。 */
const THROUGH: Move[] = STEPS.map((step) => move({ type: "elapse", step: null }, step.ms));
const prefixed =
  (...moves: Move[]) =>
  (base: PlayHistory): PlayHistory => ({ ...base, moves: [...moves, ...base.moves].slice(0, MAX_MOVES) });
const playConstructed = [
  { name: "最後まで見せる", enters: ["見せ終えた"], build: prefixed(...THROUGH) },
  {
    // 止めたあとに、止める前に仕掛けたタイマーが来る
    name: "止めてから時間が来る",
    enters: ["古いタイマー"],
    build: prefixed(move({ type: "hold", hold: "hover" }), move({ type: "elapse", step: null }, 6000)),
  },
  {
    // 次へで先に進んでから、前のコマのタイマーが来る
    name: "飛んでから前のタイマー",
    enters: ["古いタイマー"],
    build: prefixed(move({ type: "go", step: 2 }), move({ type: "elapse", step: 0 }, 5000)),
  },
  {
    // 止める理由が2つ重なり、片方を外しても止まったまま
    name: "理由が重なる",
    enters: ["理由が重なる"],
    build: prefixed(
      move({ type: "hold", hold: "user" }),
      move({ type: "hold", hold: "hover" }),
      move({ type: "release", hold: "hover" }),
    ),
  },
  {
    // マウスが乗って止まっているところでタップして動かし、user で止めて飛ぶと hover だけ残る
    name: "マウスとタップと飛ぶ",
    enters: ["理由が重なる", "飛んでも残る理由"],
    build: prefixed(
      move({ type: "hold", hold: "hover" }),
      move({ type: "tap" }),
      move({ type: "hold", hold: "hover" }),
      move({ type: "hold", hold: "user" }),
      move({ type: "go", step: 1 }),
    ),
  },
  {
    // 見せ終えたあとにタップし、頭へ飛ぶ
    name: "見せ終えてから見せ直す",
    enters: ["見せ終えた", "見せ直す"],
    build: prefixed(...THROUGH, move({ type: "tap" }), move({ type: "go", step: 0 })),
  },
  {
    name: "並びの外へ飛ぶ",
    enters: ["端に収める"],
    build: prefixed(move({ type: "go", step: LAST + 2 }), move({ type: "go", step: -2 })),
  },
];

// ---- モデル: 操作のたびに、そのときまで動いていた時間を足していく ----

type PlayState = {
  now: number;
  step: number;
  holds: ReadonlySet<Hold>;
  /** いまのコマで、`now` までに動いていた時間。 */
  played: number;
  /** 最後のコマで時間が来た（別のコマへ飛ぶまで見せ終えている）。 */
  ended: boolean;
};
/** 1歩の期待。`restarted` は頭から見せ直したか（run が増える）。`ended` は見せ終えたかの許される値。 */
type PlayExpected = {
  step: number;
  holds: Hold[];
  last: boolean;
  remaining: number;
  remainingLater: number;
  restarted: boolean;
  ended: readonly boolean[];
};

const restart = (state: PlayState, step: number): PlayState => ({
  ...state,
  step: Math.min(LAST, Math.max(0, step)),
  played: 0,
  ended: false,
  holds: new Set([...state.holds].filter((hold) => hold !== "user")),
});
const remainingOf = (state: PlayState, after: number) =>
  state.ended ? 0 : Math.max(0, STEPS[state.step]!.ms - state.played - (state.holds.size > 0 ? 0 : after));
const endedOf = (state: PlayState): readonly boolean[] => {
  if (state.ended) return [true];
  // 時間が来る前にほかの操作が届いて、再生した時間が長さに届いた。見せ終えたかは決めていない
  return state.step === LAST && state.played >= STEPS[LAST]!.ms ? [true, false] : [false];
};

function playModel({ start, moves }: PlayHistory): PlayExpected[] {
  let state: PlayState = { now: start, step: 0, holds: new Set(), played: 0, ended: false };
  return moves.map((each) => {
    const now = state.now + each.wait;
    // 動いていたあいだの時間を足す
    const ran: PlayState = { ...state, now, played: state.played + (state.holds.size > 0 ? 0 : each.wait) };
    let next = ran;
    let restarted = false;
    switch (each.type) {
      case "go":
        next = restart(ran, each.step);
        restarted = true;
        break;
      case "hold":
        next = { ...ran, holds: new Set([...ran.holds, each.hold]) };
        break;
      case "release":
        next = { ...ran, holds: new Set([...ran.holds].filter((hold) => hold !== each.hold)) };
        break;
      case "tap":
        next = { ...ran, holds: new Set(ran.holds.size > 0 ? [] : ["user"]) };
        break;
      case "elapse": {
        // 古いタイマー（もう別のコマか、止まっている）は捨てる
        const stale = (each.step ?? ran.step) !== ran.step || ran.holds.size > 0;
        if (stale) break;
        if (ran.step === LAST) next = { ...ran, ended: true };
        else {
          next = restart(ran, ran.step + 1);
          restarted = true;
        }
        break;
      }
    }
    state = next;
    return {
      step: next.step,
      holds: [...next.holds].toSorted(),
      last: next.step === LAST,
      remaining: remainingOf(next, 0),
      remainingLater: remainingOf(next, each.later),
      restarted,
      ended: endedOf(next),
    };
  });
}

// ---- Act: 本物の reducePlayback に流す ----

type PlayObserved = {
  step: number;
  holds: Hold[];
  paused: boolean;
  last: boolean;
  ended: boolean;
  remaining: number;
  remainingLater: number;
  run: number;
};

async function playDriver({ start, moves }: PlayHistory, observe: (checkpoint: string, value: unknown) => void) {
  const tutorial = await production();
  observe("steps", tutorial.TUTORIAL_STEPS);
  let playback: Playback = tutorial.startPlayback(start);
  let now = start;
  observe("start", {
    step: playback.step,
    paused: tutorial.isPaused(playback),
    remaining: tutorial.remainingMs(playback, now),
    run: playback.run,
  });
  for (const each of moves) {
    now += each.wait;
    const action: PlaybackAction =
      each.type === "elapse"
        ? { type: "elapse", step: each.step ?? playback.step, now }
        : each.type === "go"
          ? { type: "go", step: each.step, now }
          : each.type === "tap"
            ? { type: "tap", now }
            : { type: each.type, hold: each.hold, now };
    playback = tutorial.reducePlayback(playback, action);
    const value: PlayObserved = {
      step: playback.step,
      holds: [...playback.holds].toSorted(),
      paused: tutorial.isPaused(playback),
      last: tutorial.isLastStep(playback),
      ended: tutorial.isEnded(playback),
      remaining: tutorial.remainingMs(playback, now),
      remainingLater: tutorial.remainingMs(playback, now + each.later),
      run: playback.run,
    };
    observe("move", value);
  }
}
const movesOf = (trace: readonly Observation[]) =>
  trace.filter((each) => each.checkpoint === "move").map((each) => each.value as PlayObserved);
const startOf = (trace: readonly Observation[]) =>
  trace.find((each) => each.checkpoint === "start")!.value as {
    step: number;
    paused: boolean;
    remaining: number;
    run: number;
  };

function playReached({ moves }: PlayHistory, trace: readonly Observation[]): string[] {
  const observed = movesOf(trace);
  const reached = new Set<string>();
  for (const [i, obs] of observed.entries()) {
    const each = moves[i]!;
    const before = observed[i - 1] ?? { ...startOf(trace), holds: [] as Hold[] };
    if (obs.ended) reached.add("見せ終えた");
    if (each.type === "elapse" && obs.step === before.step && obs.run === before.run && !obs.ended) {
      reached.add("古いタイマー");
    }
    if (obs.holds.length > 1) reached.add("理由が重なる");
    if (each.type === "go" && before.holds.includes("user") && obs.holds.includes("hover")) {
      reached.add("飛んでも残る理由");
    }
    if (each.type === "go" && (observed[i - 1]?.ended ?? false)) reached.add("見せ直す");
    if (each.type === "go" && (each.step < 0 || each.step > LAST)) reached.add("端に収める");
  }
  return [...reached];
}

const playHistories = {
  arbitrary: playArb,
  runs: 100,
  fixedSeeds: [20_261_208],
  constructed: playConstructed,
  states: ["見せ終えた", "古いタイマー", "理由が重なる", "飛んでも残る理由", "見せ直す", "端に収める"],
};

/** 1つの「move」の観察の、ある値をすり替えた trace（較正）。`at` の歩目だけを変える。 */
const corruptMove =
  (at: (obs: PlayObserved, i: number) => boolean, change: (obs: PlayObserved) => PlayObserved) =>
  (trace: readonly Observation[]) => {
    let i = -1;
    let done = false;
    return trace.map((each) => {
      if (each.checkpoint !== "move") return each;
      i += 1;
      if (done || !at(each.value as PlayObserved, i)) return each;
      done = true;
      return { ...each, value: change(each.value as PlayObserved) };
    });
  };

oracleProperty(
  guarded({
    id: "tutorial: コマの並びと進み方",
    law: {
      statement:
        "コマは lobby、title、bet、reveal、final の順で、どれも 5 秒より長い（長さは 6、6、7、7、6 秒）。startPlayback(t) は最初のコマを動いたまま始め、残りはそのコマの長さ。どの操作のあとも、コマ、止める理由（重なりなく）、最後のコマか、残り時間（操作の時刻と、操作のないまま later ms 経った時刻）がモデルと同じ。止まっているのは理由が1つでもあるとき。残りは、コマの長さから、そのコマで動いていたあいだの時間を引いたもの（0 より下にならず、見せ終えたら 0）。",
      authority,
      limits: "時刻は整数の ms で、前の操作より戻らない。タイマーの仕掛け方は画面（Tutorial.tsx）で確かめる。",
    },
    owns: ["src/client/tutorial.ts"],
    work: WORK,
    histories: playHistories,
    model: playModel,
    driver: playDriver,
    reached: (history, trace) => playReached(history, trace),
    check: (history, trace, expected) => {
      const steps = trace.find((each) => each.checkpoint === "steps")!.value as TutorialStep[];
      const shape = (step: TutorialStep) => ({ scene: step.scene, readable: step.ms > READABLE_MS });
      const { step, paused, remaining } = startOf(trace);
      const verdict =
        differs(
          "steps",
          "コマの並び",
          steps.map((each) => shape(each)),
          STEPS.map((each) => shape(each)),
        ) ??
        differs("start", "進み方", { step, paused, remaining }, { step: 0, paused: false, remaining: STEPS[0]!.ms });
      if (verdict) return verdict;
      for (const [i, obs] of movesOf(trace).entries()) {
        const exp = expected[i]!;
        const found = differs(
          "move",
          "進み方",
          {
            step: obs.step,
            holds: obs.holds,
            paused: obs.paused,
            last: obs.last,
            remaining: obs.remaining,
            remainingLater: obs.remainingLater,
          },
          {
            step: exp.step,
            holds: exp.holds,
            paused: exp.holds.length > 0,
            last: exp.last,
            remaining: exp.remaining,
            remainingLater: exp.remainingLater,
          },
          `${i} 歩目（${JSON.stringify(history.moves[i])}）で違う`,
        );
        if (found) return found;
      }
      return pass;
    },
    calibrations: [
      {
        name: "コマの順を逆にする",
        law: "コマの並び",
        history: { constructed: "最後まで見せる" },
        corrupt: (trace) =>
          trace.map((each) =>
            each.checkpoint === "steps" ? { ...each, value: (each.value as TutorialStep[]).toReversed() } : each,
          ),
      },
      {
        name: "止めてから来たタイマーで進む",
        law: "進み方",
        history: { constructed: "止めてから時間が来る" },
        corrupt: corruptMove(
          (_obs, i) => i === 1,
          (obs) => ({ ...obs, step: obs.step + 1, remaining: STEPS[obs.step + 1]!.ms }),
        ),
      },
      {
        name: "飛ぶと hover の理由も外す",
        law: "進み方",
        history: { constructed: "マウスとタップと飛ぶ" },
        corrupt: corruptMove(
          (_obs, i) => i === 4,
          (obs) => ({ ...obs, holds: [], paused: false }),
        ),
      },
      {
        name: "止めているあいだも残りが減る",
        law: "進み方",
        history: { constructed: "理由が重なる" },
        corrupt: corruptMove(
          (_obs, i) => i === 2,
          (obs) => ({ ...obs, remainingLater: Math.max(0, obs.remaining - 500) }),
        ),
      },
    ],
  }),
);

oracleProperty(
  guarded({
    id: "tutorial: 見せ終える",
    law: {
      statement:
        "最後のコマで時間が来た（elapse）あと、別のコマへ飛ぶまでは見せ終えている（isEnded）。最後のコマでないとき、最後のコマで再生した時間がまだその長さに届かないときは見せ終えていない。頭から見せ直す（飛ぶか、時間が来て次のコマへ進む）たびに run は増え、ほかの操作では変わらない。",
      authority,
      limits:
        "最後のコマで時間が来る前に、再生した時間が長さに届いた（タイマーより先にほかの操作が届いた）ときは、見せ終えたかを決めていないので、どちらも許す。run は値でなく、増えたか変わらないかだけを見る。",
    },
    owns: ["src/client/tutorial.ts"],
    work: WORK,
    histories: playHistories,
    model: playModel,
    driver: playDriver,
    reached: (history, trace) => playReached(history, trace),
    check: (history, trace, expected) => {
      let { run } = startOf(trace);
      for (const [i, obs] of movesOf(trace).entries()) {
        const exp = expected[i]!;
        const where = `${i} 歩目（${JSON.stringify(history.moves[i])}）で違う`;
        const found =
          (exp.ended.includes(obs.ended) ? undefined : differs("move", "見せ終える", obs.ended, exp.ended[0], where)) ??
          differs(
            "move",
            "見せ直す",
            exp.restarted ? obs.run > run : obs.run === run,
            true,
            `${where}: run ${run} → ${obs.run}`,
          );
        if (found) return found;
        ({ run } = obs);
      }
      return pass;
    },
    calibrations: [
      {
        name: "見せ終えたあとのタップで終わりが消える",
        law: "見せ終える",
        history: { constructed: "見せ終えてから見せ直す" },
        corrupt: corruptMove(
          (_obs, i) => i === STEPS.length,
          (obs) => ({ ...obs, ended: false }),
        ),
      },
      {
        name: "飛んでも run が変わらない",
        law: "見せ直す",
        history: { constructed: "飛んでから前のタイマー" },
        corrupt: (trace) => {
          const { run } = startOf(trace);
          return corruptMove(
            (_obs, i) => i === 0,
            (obs) => ({ ...obs, run }),
          )(trace);
        },
      },
    ],
  }),
);

// ==== 見たことの印 ====

// ---- Arrange: 印への操作の並び ----

type SeenMove =
  /** remount はトップを離れて戻る（同じ読み込みのまま、聞いている相手をみなやめて読み始め直す） */
  | { type: "read" | "close" | "hold" | "subscribe" | "reload" | "remount" }
  /** `index` 番目に聞き始めた相手をやめる */
  | { type: "unsubscribe"; index: number };
/** `blocked` は保存を切った端末（触るだけで投げる）、`stored` は前から置き場所にある名前。 */
type SeenHistory = { blocked: boolean; stored: "none" | "this" | "other"; moves: SeenMove[] };

const seenMoveArb: fc.Arbitrary<SeenMove> = fc.oneof(
  fc.record({
    type: fc.constantFrom(
      "read" as const,
      "close" as const,
      "hold" as const,
      "subscribe" as const,
      "reload" as const,
      "remount" as const,
    ),
  }),
  fc.record({ type: fc.constant("unsubscribe" as const), index: fc.integer({ min: 0, max: 3 }) }),
);
const seenArb = fc.record({
  blocked: fc.boolean(),
  stored: fc.constantFrom("none" as const, "this" as const, "other" as const),
  moves: fc.array(seenMoveArb, { maxLength: 16 }),
});
const seenWith =
  (fields: Partial<SeenHistory>, ...moves: SeenMove[]) =>
  (base: SeenHistory): SeenHistory => ({ ...base, ...fields, moves: [...moves, ...base.moves].slice(0, 16) });
const seenConstructed = [
  {
    // 2つが聞き、1つをやめてから閉じる。もう一度閉じても知らせない。読み込み直しても印が残る
    name: "閉じて知らせる",
    enters: ["知らせる", "印が残る"],
    build: seenWith(
      { blocked: false, stored: "none" },
      { type: "subscribe" },
      { type: "subscribe" },
      { type: "unsubscribe", index: 0 },
      { type: "close" },
      { type: "hold" },
      { type: "reload" },
      { type: "read" },
    ),
  },
  {
    name: "保存を切った端末で閉じる",
    enters: ["保存を切った端末"],
    build: seenWith({ blocked: true, stored: "none" }, { type: "subscribe" }, { type: "close" }, { type: "read" }),
  },
  {
    // 保存を切った端末で閉じてトップを離れ、戻る。置き場所は読めないが、この読み込みで閉じたので出さない
    name: "閉じて離れて戻る",
    enters: ["保存を切った端末", "離れて戻る"],
    build: seenWith(
      { blocked: true, stored: "none" },
      { type: "subscribe" },
      { type: "close" },
      { type: "remount" },
      { type: "subscribe" },
      { type: "read" },
    ),
  },
  {
    // 出さないと決めても印は置かないので、読み込み直すとまた出す
    name: "この画面では出さない",
    enters: ["知らせる", "読み込み直すと出す"],
    build: seenWith(
      { blocked: false, stored: "other" },
      { type: "subscribe" },
      { type: "hold" },
      { type: "reload" },
      { type: "read" },
    ),
  },
];

// ---- モデル ----

type SeenExpected = { seen: boolean; stored: boolean; notified: number[]; threw: false };

function seenModel({ blocked, stored, moves }: SeenHistory): SeenExpected[] {
  /** 置き場所にこの印の名前がある（保存を切った端末では、あっても読めない）。 */
  let marked = stored === "this";
  let closed = false;
  /** 聞いている相手（聞き始めた順の番号）と、それぞれに知らせた回数。 */
  let listening: number[] = [];
  const counts: number[] = [];
  const seen = () => closed || (marked && !blocked);
  return moves.map((each) => {
    const was = seen();
    switch (each.type) {
      case "close":
        // 保存を切った端末には置けない。閉じたことは手元に持つ
        if (!blocked) marked = true;
        closed = true;
        break;
      case "hold":
        closed = true;
        break;
      case "subscribe":
        listening = [...listening, counts.length];
        counts.push(0);
        break;
      case "unsubscribe":
        listening = listening.filter((id) => id !== each.index);
        break;
      case "reload":
        // 新しい読み込み（新しい store）は、置き場所だけを引き継ぐ。前の読み込みで聞いていた相手には、もう知らせない
        closed = false;
        listening = [];
        break;
      case "remount":
        // 同じ読み込みのまま離れて戻る。閉じたか触ったかは残り、離れるときにみな聞くのをやめる
        listening = [];
        break;
      case "read":
        break;
    }
    // 見たかどうかが変わったときだけ知らせる（読み込み直しで変わったのは、新しい store なので誰も聞いていない）
    if (each.type !== "reload" && was !== seen()) for (const id of listening) counts[id] = (counts[id] ?? 0) + 1;
    return { seen: seen(), stored: marked, notified: [...counts], threw: false };
  });
}

// ---- Act: 本物の atom（atoms.tutorialSeen、closeTutorial、holdTutorial）を、偽の置き場所で動かす ----

const OTHER_KEY = `${APP_PREFIX}oracle-other`;

type Atoms = typeof tutorialAtoms;

/** トップが印を読み始めた（見張っている）store と、読むのをやめる関数（トップを離れる）。 */
const tops = new WeakMap<Store, () => void>();

/** トップを開いたように、`store`（なければ新しい store）で印を読み始める（読み込みごとに新しい store）。 */
function openTop(atoms: Atoms, storage: Storage, store = createStore()): Store {
  const stop = withLocalStorage(storage, () =>
    store.sub(atoms.tutorialSeen, () => {
      // 読み始める（onMount で置き場所を読む）だけで、知らせは数えない
    }),
  );
  tops.set(store, stop);
  return store;
}

async function seenDriver(
  { blocked, stored, moves }: SeenHistory,
  observe: (checkpoint: string, value: unknown) => void,
) {
  const tutorial = await production();
  const atoms = await import("../../src/client/tutorial-atoms");
  // トップが使う印は、読み始める前は見たことにし（自動で開かない）、読み始めたら、印のない置き場所では見ていない、
  // 印のある置き場所では見た
  const probe = (keys: string[]) => {
    const storage = new FakeStorage();
    for (const key of keys) storage.setItem(key, "1");
    return openTop(atoms, storage).get(atoms.tutorialSeen);
  };
  observe("tutorialSeen", {
    key: tutorial.TUTORIAL_SEEN_KEY,
    unread: createStore().get(atoms.tutorialSeen),
    empty: probe([]),
    marked: probe([tutorial.TUTORIAL_SEEN_KEY]),
  });

  const storage = new FakeStorage({ blocked });
  if (stored !== "none") storage.items.set(stored === "this" ? tutorial.TUTORIAL_SEEN_KEY : OTHER_KEY, "1");
  let store = openTop(atoms, storage);
  const listeners: Listener[] = [];
  for (const each of moves) {
    const current = store;
    let threw = false;
    try {
      store = withLocalStorage(storage, () => applySeen(atoms, current, storage, each, listeners));
    } catch {
      threw = true;
    }
    const seen = store.get(atoms.tutorialSeen);
    const notified = listeners.map((listener) => listener.heard.count);
    observe("seen", { seen, stored: storage.items.has(tutorial.TUTORIAL_SEEN_KEY), notified, threw });
  }
}

/** 聞き始めた相手。知らされた回数と、やめる関数。 */
type Listener = { heard: { count: number }; stop: () => void };

/** 1つの操作を印に通し、そのあとの store（読み込み直したら新しい store）を返す。聞き始めた相手は `listeners` に足す。 */
function applySeen(atoms: Atoms, store: Store, storage: Storage, each: SeenMove, listeners: Listener[]): Store {
  switch (each.type) {
    case "close":
      store.set(atoms.closeTutorial);
      return store;
    case "hold":
      store.set(atoms.holdTutorial);
      return store;
    case "read":
      store.get(atoms.tutorialSeen);
      return store;
    case "subscribe": {
      const heard = { count: 0 };
      const stop = store.sub(atoms.tutorialSeen, () => {
        heard.count += 1;
      });
      listeners.push({ heard, stop });
      return store;
    }
    case "unsubscribe":
      listeners[each.index]?.stop();
      return store;
    case "reload":
      return openTop(atoms, storage);
    case "remount":
      // トップを離れる（どの画面も読まなくなる）。戻ると、同じ store で読み始め直す（onMount で置き場所を読み直す）
      for (const listener of listeners) listener.stop();
      tops.get(store)?.();
      return openTop(atoms, storage, store);
  }
}

oracleProperty(
  guarded({
    id: "tutorial: 見たことの印",
    law: {
      statement:
        "どの操作のあとも、atoms.tutorialSeen は「この読み込みで閉じた（closeTutorial）か触った（holdTutorial）か、置き場所にこの印の名前がある」と同じ（保存を切った端末では置き場所を読めないので、名前があってもないとみなす）。閉じると置き場所が使えれば印を置き、触っても置かない。見たかどうかが変わったときだけ、聞いている相手（やめた相手を除く）に1回ずつ知らせる。保存を切った端末でもどの操作も投げない。読み込み直す（新しい store で読み始める）と、置き場所の印だけが残る。トップを離れて戻る（同じ store で読み始め直す）と、閉じたか触ったかも残る（保存を切った端末でも）。読み始める前（事前生成）は見たことにする。印は、アプリの名前（party-game:）の下の TUTORIAL_SEEN_KEY に置く。",
      authority,
      limits: "置き場所は FakeStorage（localStorage の形）。印の値の中身は判定しない。",
    },
    owns: ["src/client/tutorial.ts", "src/client/tutorial-atoms.ts"],
    work: WORK,
    histories: {
      arbitrary: seenArb,
      runs: 100,
      fixedSeeds: [20_261_208],
      constructed: seenConstructed,
      states: ["知らせる", "印が残る", "保存を切った端末", "読み込み直すと出す", "離れて戻る"],
    },
    model: seenModel,
    driver: seenDriver,
    reached: (history, trace) => {
      const observed = trace.filter((each) => each.checkpoint === "seen").map((each) => each.value as SeenExpected);
      const reached = new Set<string>();
      for (const [i, obs] of observed.entries()) {
        const each = history.moves[i]!;
        if (obs.notified.some((count) => count > 0)) reached.add("知らせる");
        if (each.type === "reload" && obs.stored && obs.seen) reached.add("印が残る");
        if (history.blocked && each.type === "close" && obs.seen) reached.add("保存を切った端末");
        if (each.type === "reload" && i > 0 && observed[i - 1]!.seen && !obs.seen) reached.add("読み込み直すと出す");
        if (each.type === "remount" && history.blocked && obs.seen) reached.add("離れて戻る");
      }
      return [...reached];
    },
    check: (history, trace, expected) => {
      const top = trace.find((each) => each.checkpoint === "tutorialSeen")!.value as {
        key: string;
        unread: boolean;
        empty: boolean;
        marked: boolean;
      };
      const verdict = differs(
        "tutorialSeen",
        "トップの印",
        { prefixed: top.key.startsWith(APP_PREFIX), unread: top.unread, empty: top.empty, marked: top.marked },
        { prefixed: true, unread: true, empty: false, marked: true },
      );
      if (verdict) return verdict;
      const observed = trace.filter((each) => each.checkpoint === "seen").map((each) => each.value);
      for (const [i, obs] of observed.entries()) {
        const found = differs(
          "seen",
          "見たことの印",
          obs,
          expected[i],
          `${i} 歩目（${JSON.stringify(history.moves[i])}）で違う`,
        );
        if (found) return found;
      }
      return pass;
    },
    calibrations: [
      {
        name: "トップの印をアプリの名前の下に置かない",
        law: "トップの印",
        history: { constructed: "閉じて知らせる" },
        corrupt: (trace) =>
          trace.map((each) =>
            each.checkpoint === "tutorialSeen"
              ? { ...each, value: { ...(each.value as object), key: "tutorial-seen:v1" } }
              : each,
          ),
      },
      {
        name: "もう一度閉じても知らせる",
        law: "見たことの印",
        history: { constructed: "閉じて知らせる" },
        corrupt: (trace) => {
          let i = -1;
          return trace.map((each) => {
            if (each.checkpoint !== "seen") return each;
            i += 1;
            const value = each.value as SeenExpected;
            return i === 4
              ? { ...each, value: { ...value, notified: value.notified.map((count) => count + 1) } }
              : each;
          });
        },
      },
      {
        name: "出さないと決めると印を置く",
        law: "見たことの印",
        history: { constructed: "この画面では出さない" },
        corrupt: (trace) =>
          trace.map((each) =>
            each.checkpoint === "seen"
              ? { ...each, value: { ...(each.value as SeenExpected), stored: true, seen: true } }
              : each,
          ),
      },
    ],
  }),
);

// ==== トップの部屋番号の欄 ====

// ---- Arrange: 欄への操作の並び ----

type CodeMove =
  | { type: "type"; input: string }
  | { type: "leave" }
  /** トップに戻る。`typed` と `focused` は、読み始める前の欄の文字と、main の中に焦点があるか */
  | { type: "enter"; typed: string; focused: boolean };
type CodeHistory = { typed: string; focused: boolean; preloader: boolean; moves: CodeMove[] };

const keyArb = fc.constantFrom(
  "0",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
  "１",
  "２",
  "３",
  "５",
  "７",
  "a",
  "-",
  " ",
);
const inputArb = fc.string({ unit: keyArb, maxLength: 6 });
const codeMoveArb: fc.Arbitrary<CodeMove> = fc.oneof(
  fc.record({ type: fc.constant("type" as const), input: inputArb }),
  fc.record({ type: fc.constant("leave" as const) }),
  fc.record({ type: fc.constant("enter" as const), typed: inputArb, focused: fc.boolean() }),
);
const codeArb = fc.record({
  typed: inputArb,
  focused: fc.boolean(),
  preloader: fc.boolean(),
  moves: fc.array(codeMoveArb, { maxLength: 12 }),
});
const codeWith =
  (fields: Partial<CodeHistory>, ...moves: CodeMove[]) =>
  (base: CodeHistory): CodeHistory => ({ ...base, ...fields, moves: [...moves, ...base.moves].slice(0, 12) });

const codeConstructed = [
  {
    name: "4桁でのぞく",
    enters: ["のぞく"],
    build: codeWith(
      { typed: "", focused: false, preloader: true },
      { type: "type", input: "12" },
      { type: "type", input: "1234" },
      { type: "type", input: "1234a" },
      { type: "type", input: "１２３５" },
    ),
  },
  {
    name: "読む前に打った",
    enters: ["読む前に打った", "のぞく"],
    build: codeWith({ typed: "4５6７", focused: false, preloader: true }, { type: "type", input: "4567" }),
  },
  {
    name: "数字のない文字を打ってあった",
    enters: ["読む前に打った"],
    build: codeWith({ typed: "a-", focused: false, preloader: false }),
  },
  {
    name: "離れて打って戻る",
    enters: ["離れて戻る", "読む前に打った", "のぞく"],
    build: codeWith(
      { typed: "", focused: false, preloader: true },
      { type: "leave" },
      { type: "type", input: "1234" },
      { type: "enter", typed: "1234", focused: false },
    ),
  },
  {
    name: "欄にいただけ",
    enters: ["欄にいただけ"],
    build: codeWith({ typed: "", focused: true, preloader: false }),
  },
  {
    name: "離れて戻る",
    enters: ["離れて戻る", "読む前に打った"],
    build: codeWith(
      { typed: "", focused: false, preloader: true },
      { type: "type", input: "98" },
      { type: "leave" },
      { type: "enter", typed: "98", focused: false },
    ),
  },
];

// ---- モデル ----

type CodeExpected = {
  value: string;
  held: boolean | null;
  shown: string[];
  preloads: string[];
  returned?: string | null;
};

/** 欄の値（数字だけ、全角は半角に、4桁まで）と、のぞく番号（値が変わって4桁そろったときだけ）。 */
function typeCode(current: string, input: string): { value: string; preload: string | null } {
  const value = input.normalize("NFKC").replaceAll(/\D/gu, "").slice(0, 4);
  return { value, preload: value !== current && /^\d{4}$/u.test(value) ? value : null };
}

function codeModel({ typed, focused, preloader, moves }: CodeHistory): CodeExpected[] {
  let value = "";
  let held = false;
  let mounted = false;
  let shown: string[] = [];
  let preloads: string[] = [];
  const preload = (code: string | null) => {
    if (code !== null && preloader) preloads.push(code);
  };
  const enter = (before: string, inMain: boolean) => {
    mounted = true;
    if (before !== "" || inMain) held = true;
    const typedNow = typeCode(value, before);
    ({ value } = typedNow);
    shown.push(value);
    preload(typedNow.preload);
  };
  const record = (extra: Partial<CodeExpected> = {}): CodeExpected => {
    const out = { value, held: mounted ? held : null, shown, preloads, ...extra };
    shown = [];
    preloads = [];
    return out;
  };
  enter(typed, focused);
  return [
    record(),
    ...moves.map((each) => {
      if (each.type === "enter") {
        if (!mounted) enter(each.typed, each.focused);
        return record();
      }
      if (each.type === "leave") {
        if (mounted) value = "";
        mounted = false;
        return record();
      }
      const typedNow = typeCode(value, each.input);
      ({ value } = typedNow);
      preload(typedNow.preload);
      return record({ returned: typedNow.preload });
    }),
  ];
}

// ---- Act: 本物の atom（atoms.homeCode、tutorialSeen）を、偽のページとのぞく相手で動かす ----

/** 購読して atom を mount させるだけ。知らせは見ない（見るのは store.get の値）。 */
const keepMounted = (): undefined => undefined;

async function codeDriver(history: CodeHistory, observe: (checkpoint: string, value: unknown) => void) {
  const { HOME_CODE_FIELD } = await import("../../src/client/room-url");
  const atoms = await import("../../src/client/tutorial-atoms");
  const blank = createStore();
  const page = blank.get(atoms.homePage);
  const filled = fakeHomeDocument(HOME_CODE_FIELD, { typed: "12", focused: true });
  const away = fakeHomeDocument(HOME_CODE_FIELD, { typed: "", focused: false });
  const written = fakeHomeDocument(HOME_CODE_FIELD, { typed: "", focused: false });
  written.act(() => page.showCode("34"));
  observe("defaults", {
    field: HOME_CODE_FIELD,
    value: blank.get(atoms.homeCode),
    preloader: blank.get(atoms.roomPreloader),
    filled: filled.act(() => page.touched()),
    away: away.act(() => page.touched()),
    shown: written.input.value,
  });

  const store = createStore();
  const calls = { shown: [] as string[], preloads: [] as string[] };
  let touched = { typed: history.typed, focused: history.focused };
  // 本物のページと同じく、書き直した値は欄に残り、あとから読む touched() にも見える
  store.set(atoms.homePage, {
    touched: () => touched,
    showCode: (code) => {
      calls.shown.push(code);
      touched = { ...touched, typed: code };
    },
  });
  if (history.preloader) {
    store.set(atoms.roomPreloader, {
      preload: (code) => {
        calls.preloads.push(code);
      },
    });
  }
  const storage = new FakeStorage();
  let stops: (() => void)[] = [];
  const enter = () => {
    // トップ（src/routes/index.tsx）と同じく、欄を先に読み、遊び方のアニメをあとで読む
    stops = withLocalStorage(storage, () => [
      store.sub(atoms.homeCode, keepMounted),
      store.sub(atoms.tutorialSeen, keepMounted),
    ]);
  };
  const record = (extra: object = {}) =>
    observe("code", {
      value: store.get(atoms.homeCode),
      held: stops.length > 0 ? withLocalStorage(storage, () => store.get(atoms.tutorialSeen)) : null,
      shown: calls.shown.splice(0),
      preloads: calls.preloads.splice(0),
      ...extra,
    });
  enter();
  record();
  for (const each of history.moves) {
    switch (each.type) {
      case "enter":
        if (stops.length === 0) {
          touched = { typed: each.typed, focused: each.focused };
          enter();
        }
        record();
        break;
      case "leave":
        for (const stop of stops) stop();
        stops = [];
        record();
        break;
      case "type":
        record({ returned: store.set(atoms.homeCode, each.input) });
        break;
    }
  }
}

oracleProperty(
  guarded({
    id: "tutorial: トップの部屋番号の欄",
    law: {
      statement:
        "欄の値は、打った文字を数字だけ（全角は半角に）4桁までにしたもの。値が変わって4桁そろったときだけ、のぞく相手（あれば）にその番号でのぞかせ、書いた結果としてその番号を返す（ほかは null）。トップが読み始めたときは、それまでに欄に打ってあった文字を同じように拾ってページの欄に書き直し、打ってあるか main の中に焦点があれば、この画面では遊び方のアニメを自動で開かない。離れると欄の値は空に戻る。読み始める前の値は空で、のぞく相手は null。本物のページは、main と、名前が code の欄を読み書きする。",
      authority:
        "src/client/tutorial-atoms.ts の homeCode と tutorialSeen、src/client/room-url.ts の typeRoomCode と HOME_CODE_FIELD、src/client/dom.ts の touchedBeforeStart と showField",
      limits:
        "ページは偽物（読み始める前の欄と焦点、書き直した値を覚えるだけ）。のぞいたあとのルームの読み込みは判定しない。",
    },
    owns: ["src/client/tutorial-atoms.ts"],
    work: WORK,
    histories: {
      arbitrary: codeArb,
      runs: 100,
      fixedSeeds: [20_261_210],
      constructed: codeConstructed,
      states: ["のぞく", "読む前に打った", "欄にいただけ", "離れて戻る"],
    },
    model: codeModel,
    driver: codeDriver,
    reached: (history, trace) => {
      const observed = trace.filter((each) => each.checkpoint === "code").map((each) => each.value as CodeExpected);
      const reached = new Set<string>();
      if (observed.some((obs) => obs.preloads.length > 0)) reached.add("のぞく");
      const enters = [
        { typed: history.typed, focused: history.focused, after: false },
        ...history.moves.flatMap((each, i) =>
          each.type === "enter" && history.moves.slice(0, i).some((earlier) => earlier.type === "leave")
            ? [{ typed: each.typed, focused: each.focused, after: true }]
            : [],
        ),
      ];
      for (const each of enters) {
        if (each.typed !== "") reached.add("読む前に打った");
        if (each.typed === "" && each.focused) reached.add("欄にいただけ");
        if (each.after) reached.add("離れて戻る");
      }
      return [...reached];
    },
    check: (history, trace, expected) => {
      const defaults = trace.find((each) => each.checkpoint === "defaults")!.value;
      const verdict = differs("defaults", "読み始める前と本物のページ", defaults, {
        field: "code",
        value: "",
        preloader: null,
        filled: { typed: "12", focused: true },
        away: { typed: "", focused: false },
        shown: "34",
      });
      if (verdict) return verdict;
      const observed = trace.filter((each) => each.checkpoint === "code").map((each) => each.value);
      for (const [i, obs] of observed.entries()) {
        const found = differs(
          "code",
          "部屋番号の欄",
          obs,
          expected[i],
          `${i} 歩目（${i === 0 ? "読み始め" : JSON.stringify(history.moves[i - 1])}）で違う`,
        );
        if (found) return found;
      }
      return pass;
    },
    calibrations: [
      {
        name: "同じ4桁を打ち直してものぞく",
        law: "部屋番号の欄",
        history: { constructed: "4桁でのぞく" },
        corrupt: (trace) => {
          let i = -1;
          return trace.map((each) => {
            if (each.checkpoint !== "code") return each;
            i += 1;
            const value = each.value as CodeExpected;
            return i === 3 ? { ...each, value: { ...value, preloads: ["1234"], returned: "1234" } } : each;
          });
        },
      },
      {
        name: "欄にいただけでは止めない",
        law: "部屋番号の欄",
        history: { constructed: "欄にいただけ" },
        corrupt: (trace) =>
          trace.map((each) =>
            each.checkpoint === "code" ? { ...each, value: { ...(each.value as CodeExpected), held: false } } : each,
          ),
      },
      {
        name: "本物のページが欄を書き直さない",
        law: "読み始める前と本物のページ",
        history: { constructed: "欄にいただけ" },
        corrupt: (trace) =>
          trace.map((each) =>
            each.checkpoint === "defaults" ? { ...each, value: { ...(each.value as object), shown: "" } } : each,
          ),
      },
    ],
  }),
);
