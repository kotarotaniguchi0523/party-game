/**
 * 遊び方のアニメの進み方と、見たことの印（src/client/tutorial.ts）。
 * 進み方は時刻を渡す純粋な関数なので、時刻の数を並べて確かめる。印の置き場所（localStorage）は外の境界なので、
 * test/fakes.ts の FakeStorage を渡す。
 */
import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";
import {
  createSeenFlag,
  isEnded,
  isLastStep,
  isPaused,
  reducePlayback,
  remainingMs,
  startPlayback,
  TUTORIAL_SEEN_KEY,
  TUTORIAL_STEPS,
} from "../src/client/tutorial";
import type { Playback, PlaybackAction } from "../src/client/tutorial";
import { FakeStorage, withLocalStorage } from "./fakes";

const LAST = TUTORIAL_STEPS.length - 1;
const msOf = (step: number) => TUTORIAL_STEPS[step]!.ms;

/** 時刻 0 に始めた再生に、操作を順に流す。 */
function play(...actions: PlaybackAction[]): Playback {
  let playback = startPlayback(0);
  for (const action of actions) playback = reducePlayback(playback, action);
  return playback;
}

describe("コマの並び", () => {
  it("遊び方の文と同じ順に、ルーム作り、曲名、賭け、開示、最終結果を見せる", () => {
    // Act
    const scenes = TUTORIAL_STEPS.map((step) => step.scene);

    // Assert
    expect(scenes).toEqual(["lobby", "title", "bet", "reveal", "final"]);
  });

  it("どのコマも、読み終えられるよう5秒より長く見せる", () => {
    // Act
    const shortest = Math.min(...TUTORIAL_STEPS.map((step) => step.ms));

    // Assert
    expect(shortest).toBeGreaterThan(5000);
  });
});

describe("自動で進む", () => {
  it("始めたときは最初のコマで、そのコマの長さだけ残っている", () => {
    // Act
    const playback = startPlayback(100);

    // Assert
    expect(playback.step).toBe(0);
    expect(isPaused(playback)).toBe(false);
    expect(remainingMs(playback, 100)).toBe(msOf(0));
  });

  it("時間が経つと残りが減り、コマの長さを過ぎても 0 より下にならない", () => {
    // Arrange
    const playback = startPlayback(0);

    // Act
    const halfway = remainingMs(playback, 1000);
    const over = remainingMs(playback, msOf(0) + 5000);

    // Assert
    expect(halfway).toBe(msOf(0) - 1000);
    expect(over).toBe(0);
  });

  it("コマの時間が来ると次のコマへ進み、その時刻から測り直す", () => {
    // Act
    const playback = play({ type: "elapse", step: 0, now: 6000 });

    // Assert
    expect(playback.step).toBe(1);
    expect(remainingMs(playback, 6000)).toBe(msOf(1));
  });

  it("最後のコマで時間が来ると、そこで止まって残りは 0 のまま", () => {
    // Arrange
    const last = play({ type: "go", step: LAST, now: 0 });

    // Act
    const ended = reducePlayback(last, { type: "elapse", step: LAST, now: 9000 });

    // Assert
    expect(ended.step).toBe(LAST);
    expect(isLastStep(ended)).toBe(true);
    expect(remainingMs(ended, 9000)).toBe(0);
    expect(remainingMs(ended, 99_000)).toBe(0);
  });

  it("見せ終えたのは、最後のコマで時間が来たときだけ。止めても、頭から見せ直しても終わっていない", () => {
    // Arrange
    const last = play({ type: "go", step: LAST, now: 0 });
    const ended = reducePlayback(last, { type: "elapse", step: LAST, now: msOf(LAST) });

    // Act
    const states = {
      before: isEnded(play({ type: "elapse", step: 0, now: msOf(0) })),
      playing: isEnded(last),
      pausedOnLast: isEnded(reducePlayback(last, { type: "tap", now: 1000 })),
      ended: isEnded(ended),
      tappedAfterEnd: isEnded(reducePlayback(ended, { type: "tap", now: 99_000 })),
      restarted: isEnded(reducePlayback(ended, { type: "go", step: 0, now: 99_000 })),
    };

    // Assert
    expect(states).toEqual({
      before: false,
      playing: false,
      pausedOnLast: false,
      ended: true,
      tappedAfterEnd: true,
      restarted: false,
    });
  });

  it("最後のコマだけが最後のコマ", () => {
    // Act
    const lasts = TUTORIAL_STEPS.map((_, step) => isLastStep(play({ type: "go", step, now: 0 })));

    // Assert
    expect(lasts).toEqual(TUTORIAL_STEPS.map((_, step) => step === LAST));
  });

  it("時間が来るたびに進めると、全部のコマを順に見せて最後のコマで止まる", () => {
    // Act
    const steps = TUTORIAL_STEPS.map(
      (_, i) =>
        play(
          ...Array.from(
            { length: i + 1 },
            (__, done) => ({ type: "elapse", step: Math.min(done, LAST), now: 0 }) as const,
          ),
        ).step,
    );

    // Assert
    expect(steps).toEqual([1, 2, 3, 4, 4]);
  });
});

describe("頭から見せ直す", () => {
  it("同じコマへ飛び直しても、頭から見せ直す番号が変わる（止めたり動かしたりでは変わらない）", () => {
    // Arrange
    const started = startPlayback(0);

    // Act
    const paused = reducePlayback(started, { type: "tap", now: 1000 });
    const again = reducePlayback(paused, { type: "go", step: 0, now: 2000 });

    // Assert
    expect(paused.run).toBe(started.run);
    expect(again.run).not.toBe(started.run);
    expect(remainingMs(again, 2000)).toBe(msOf(0));
  });
});

describe("古いタイマー", () => {
  it("次へで先に進んでいたら、前のコマのために測っていた時間が来ても、もう1コマ進まない", () => {
    // Arrange: 2コマ目の時間が来るのと同じときに、次へで3コマ目へ進んだ
    const next = play({ type: "elapse", step: 0, now: 6000 }, { type: "go", step: 2, now: 11_999 });

    // Act
    const stale = reducePlayback(next, { type: "elapse", step: 1, now: 12_000 });

    // Assert
    expect(stale).toBe(next);
  });

  it("止めたあとに時間が来ても進まず、残りは止めたときのまま", () => {
    // Arrange: 時間が来る直前に、マウスが乗った
    const paused = play({ type: "hold", hold: "hover", now: 5999 });

    // Act
    const stale = reducePlayback(paused, { type: "elapse", step: 0, now: 6000 });

    // Assert
    expect(stale).toBe(paused);
    expect(remainingMs(stale, 9000)).toBe(1);
  });
});

describe("次へ、戻る", () => {
  it("飛んだコマを頭から見せる", () => {
    // Arrange
    const playback = play({ type: "elapse", step: 0, now: 6000 });

    // Act
    const next = reducePlayback(playback, { type: "go", step: 2, now: 7000 });
    const back = reducePlayback(next, { type: "go", step: 1, now: 8000 });

    // Assert
    expect(next.step).toBe(2);
    expect(remainingMs(next, 7000)).toBe(msOf(2));
    expect(back.step).toBe(1);
    expect(remainingMs(back, 8000)).toBe(msOf(1));
  });

  it("並びの外へは行かず、端のコマに収める", () => {
    // Act
    const before = play({ type: "go", step: -1, now: 0 });
    const after = play({ type: "go", step: LAST + 1, now: 0 });

    // Assert
    expect(before.step).toBe(0);
    expect(after.step).toBe(LAST);
  });

  it("止めるボタンで止めていても、飛んだ先は再生する。マウスが乗っている止め方はそのまま", () => {
    // Arrange
    const held = play({ type: "hold", hold: "user", now: 0 }, { type: "hold", hold: "hover", now: 0 });

    // Act
    const moved = reducePlayback(held, { type: "go", step: 1, now: 500 });

    // Assert
    expect(moved.holds).toEqual(["hover"]);
  });
});

describe("止める", () => {
  it("止めているあいだは残りが減らず、動かすと止めたところから続ける", () => {
    // Arrange: 1秒再生して止める
    const paused = play({ type: "hold", hold: "user", now: 1000 });

    // Act: 10秒止めてから動かし、さらに1秒
    const whilePaused = remainingMs(paused, 11_000);
    const resumed = reducePlayback(paused, { type: "release", hold: "user", now: 11_000 });

    // Assert
    expect(isPaused(paused)).toBe(true);
    expect(whilePaused).toBe(msOf(0) - 1000);
    expect(isPaused(resumed)).toBe(false);
    expect(remainingMs(resumed, 12_000)).toBe(msOf(0) - 2000);
  });

  it("次のコマに進んでから止めても、そのコマで再生した分だけ残りが減る", () => {
    // Arrange: 6秒で次のコマへ進み、1秒再生した
    const second = play({ type: "elapse", step: 0, now: 6000 });

    // Act
    const paused = reducePlayback(second, { type: "hold", hold: "user", now: 7000 });

    // Assert
    expect(remainingMs(paused, 30_000)).toBe(msOf(1) - 1000);
  });

  it("止めているあいだに時間が来ても、止めた分はあとで再生する", () => {
    // Arrange: 止めたまま、止める前に決めた時刻を過ぎた
    const paused = play({ type: "hold", hold: "hover", now: 2000 });

    // Act
    const resumed = reducePlayback(paused, { type: "release", hold: "hover", now: 60_000 });

    // Assert
    expect(remainingMs(resumed, 60_000)).toBe(msOf(0) - 2000);
  });

  it("止める理由が2つあれば、両方を外すまで止まったまま", () => {
    // Arrange
    const both = play({ type: "hold", hold: "user", now: 1000 }, { type: "hold", hold: "hover", now: 2000 });

    // Act
    const one = reducePlayback(both, { type: "release", hold: "hover", now: 3000 });
    const none = reducePlayback(one, { type: "release", hold: "user", now: 4000 });

    // Assert
    expect(isPaused(one)).toBe(true);
    expect(remainingMs(one, 9000)).toBe(msOf(0) - 1000);
    expect(isPaused(none)).toBe(false);
    expect(remainingMs(none, 5000)).toBe(msOf(0) - 2000);
  });

  it("同じ理由で2回止めても、1回動かせば動く", () => {
    // Arrange
    const twice = play({ type: "hold", hold: "user", now: 1000 }, { type: "hold", hold: "user", now: 3000 });

    // Act
    const resumed = reducePlayback(twice, { type: "release", hold: "user", now: 4000 });

    // Assert
    expect(twice.holds).toEqual(["user"]);
    expect(remainingMs(twice, 3000)).toBe(msOf(0) - 1000);
    expect(isPaused(resumed)).toBe(false);
  });

  it("止めていない理由を外しても、動いたまま残りは変わらない", () => {
    // Act
    const released = play({ type: "release", hold: "hover", now: 1500 });

    // Assert
    expect(isPaused(released)).toBe(false);
    expect(remainingMs(released, 2000)).toBe(msOf(0) - 2000);
  });

  it("コマのタップは、動いていれば止めるボタンと同じに止める", () => {
    // Act
    const tapped = play({ type: "tap", now: 1000 });

    // Assert
    expect(tapped.holds).toEqual(["user"]);
    expect(remainingMs(tapped, 9000)).toBe(msOf(0) - 1000);
  });

  it("マウスが乗って止まっているところでタップすると、どの理由も外して動かす", () => {
    // Arrange
    const hovered = play({ type: "hold", hold: "hover", now: 1000 });

    // Act
    const tapped = reducePlayback(hovered, { type: "tap", now: 3000 });
    const left = reducePlayback(tapped, { type: "release", hold: "hover", now: 4000 });

    // Assert
    expect(isPaused(tapped)).toBe(false);
    expect(isPaused(left)).toBe(false);
    expect(remainingMs(left, 4000)).toBe(msOf(0) - 2000);
  });

  it("タップをもう一度すると、止めたところから動かす", () => {
    // Act
    const paused = play({ type: "tap", now: 1000 });
    const resumed = reducePlayback(paused, { type: "tap", now: 5000 });

    // Assert
    expect(paused.holds).toEqual(["user"]);
    expect(resumed.holds).toEqual([]);
    expect(remainingMs(resumed, 6000)).toBe(msOf(0) - 2000);
  });

  it("どう止めたり動かしたりしても、再生した時間は経った時間を超えず、残りはコマの長さを超えない", () => {
    // Arrange
    const ActionArb = fc.oneof(
      fc.record({ type: fc.constantFrom("hold", "release"), hold: fc.constantFrom("user", "hover") }),
      fc.record({ type: fc.constant("go"), step: fc.integer({ min: -2, max: LAST + 2 }) }),
      fc.record({ type: fc.constant("elapse"), step: fc.integer({ min: 0, max: LAST }) }),
      fc.record({ type: fc.constant("tap") }),
    );

    fc.assert(
      fc.property(fc.array(fc.tuple(ActionArb, fc.nat(3000))), (list) => {
        // Act: 操作のたびに時刻を進める
        let now = 0;
        let playback = startPlayback(0);
        for (const [action, wait] of list) {
          now += wait;
          playback = reducePlayback(playback, { ...action, now });
        }

        // Assert
        const left = remainingMs(playback, now);

        expect(left).toBeGreaterThanOrEqual(0);
        expect(left).toBeLessThanOrEqual(msOf(playback.step));
        expect(playback.step).toBeGreaterThanOrEqual(0);
        expect(playback.step).toBeLessThanOrEqual(LAST);
      }),
    );
  });
});

describe("見たことの印", () => {
  it("印は、端末に置くほかのもの（参加証）と同じく、このアプリの名前の下に置く", () => {
    // Act
    const [app] = TUTORIAL_SEEN_KEY.split(":");

    // Assert
    expect(app).toBe("party-game");
  });

  it("初めての端末では、見ていない", () => {
    // Arrange
    const flag = createSeenFlag(TUTORIAL_SEEN_KEY);

    // Act
    const seen = withLocalStorage(new FakeStorage(), () => flag.hasSeen());

    // Assert
    expect(seen).toBe(false);
  });

  it("閉じると端末に印を置き、次に開いたトップ（別の読み込み）でも見たことになる", () => {
    // Arrange
    const storage = new FakeStorage();

    // Act
    withLocalStorage(storage, () => createSeenFlag(TUTORIAL_SEEN_KEY).markSeen());
    const seen = withLocalStorage(storage, () => createSeenFlag(TUTORIAL_SEEN_KEY).hasSeen());

    // Assert
    expect(storage.items.has(TUTORIAL_SEEN_KEY)).toBe(true);
    expect(seen).toBe(true);
  });

  it("ほかの名前の印は、見たことにしない", () => {
    // Arrange
    const storage = new FakeStorage();
    storage.items.set("party-game:tutorial-seen:v0", "1");

    // Act
    const seen = withLocalStorage(storage, () => createSeenFlag(TUTORIAL_SEEN_KEY).hasSeen());

    // Assert
    expect(seen).toBe(false);
  });

  it("保存を切った端末でも投げず、閉じたあとはその画面のあいだ見たことにする", () => {
    // Arrange
    const storage = new FakeStorage({ blocked: true });
    const flag = createSeenFlag(TUTORIAL_SEEN_KEY);

    // Act
    const before = withLocalStorage(storage, () => flag.hasSeen());
    withLocalStorage(storage, () => flag.markSeen());
    const after = withLocalStorage(storage, () => flag.hasSeen());

    // Assert
    expect(before).toBe(false);
    expect(after).toBe(true);
  });

  it("印を置くと、読んでいる画面に知らせる。やめた画面には知らせない", () => {
    // Arrange
    const flag = createSeenFlag(TUTORIAL_SEEN_KEY);
    const heard: string[] = [];
    flag.subscribe(() => {
      heard.push("a");
    });
    const stop = flag.subscribe(() => {
      heard.push("b");
    });
    stop();

    // Act
    withLocalStorage(new FakeStorage(), () => flag.markSeen());

    // Assert
    expect(heard).toEqual(["a"]);
  });

  it("この画面では出さないと決めると、印は置かずに、読み込み直すまで見たことにして知らせる", () => {
    // Arrange
    const storage = new FakeStorage();
    const flag = createSeenFlag(TUTORIAL_SEEN_KEY);
    const heard: string[] = [];
    flag.subscribe(() => {
      heard.push("a");
    });

    // Act
    withLocalStorage(storage, () => flag.skipThisPage());
    const seen = withLocalStorage(storage, () => flag.hasSeen());
    const reloaded = withLocalStorage(storage, () => createSeenFlag(TUTORIAL_SEEN_KEY).hasSeen());

    // Assert
    expect(seen).toBe(true);
    expect(heard).toEqual(["a"]);
    expect(storage.items.has(TUTORIAL_SEEN_KEY)).toBe(false);
    expect(reloaded).toBe(false);
  });

  it("出さないと決めたあとにもう一度決めても、印は変わらないので知らせない", () => {
    // Arrange
    const flag = createSeenFlag(TUTORIAL_SEEN_KEY);
    const heard: string[] = [];
    flag.subscribe(() => {
      heard.push("a");
    });

    // Act
    withLocalStorage(new FakeStorage(), () => {
      flag.skipThisPage();
      flag.skipThisPage();
      flag.markSeen();
    });

    // Assert
    expect(heard).toEqual(["a"]);
  });
});
