/**
 * 遊び方のアニメの進み方（src/client/tutorial.ts）と、見たことの印と部品の読み込みの atom（src/client/tutorial-atoms.ts）。
 * 進み方は時刻を渡す純粋な関数なので、時刻の数を並べて確かめる。印の置き場所（localStorage）は外の境界なので、
 * test/fakes.ts の FakeStorage を渡す。
 */
import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";
import { createStore } from "jotai/vanilla";
import * as atoms from "../src/client/tutorial-atoms";
import {
  isEnded,
  isLastStep,
  isPaused,
  reducePlayback,
  remainingMs,
  startPlayback,
  TUTORIAL_SEEN_KEY,
  TUTORIAL_STEPS,
  tutorialSeenStorage,
} from "../src/client/tutorial";
import type { Playback, PlaybackAction, TutorialProps } from "../src/client/tutorial";
import type { ComponentType } from "react";
import { FakeHomePage, FakePreloader, FakeStorage, withLocalStorage } from "./fakes";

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

/** トップを開いたように、新しい store（ページの読み込みごと）で印を読み始める。聞いた回数は読み始めたあとから数える。 */
function openTop(storage: Storage): { store: ReturnType<typeof createStore>; heard: { count: number } } {
  const store = createStore();
  const heard = { count: 0 };
  withLocalStorage(storage, () =>
    store.sub(atoms.tutorialSeen, () => {
      heard.count += 1;
    }),
  );
  heard.count = 0;
  return { store, heard };
}

describe("見たことの印", () => {
  it("印は、端末に置くほかのもの（参加証）と同じく、このアプリの名前の下に置く", () => {
    // Act
    const [app] = TUTORIAL_SEEN_KEY.split(":");

    // Assert
    expect(app).toBe("party-game");
  });

  it("読み始める前（事前生成した HTML と、動き出した最初の描画）は見たことにして、自動で開かない", () => {
    // Act
    const store = createStore();

    // Assert
    expect(store.get(atoms.tutorialSeen)).toBe(true);
    expect(store.get(atoms.tutorialOpen)).toBe(false);
  });

  it("初めての端末では、見ていないので自動で開く", () => {
    // Act
    const { store } = openTop(new FakeStorage());

    // Assert
    expect(store.get(atoms.tutorialSeen)).toBe(false);
    expect(store.get(atoms.tutorialOpen)).toBe(true);
  });

  it("閉じると端末に印を置き、次に開いたトップ（別の読み込み）でも見たことになる", () => {
    // Arrange
    const storage = new FakeStorage();
    const { store } = openTop(storage);

    // Act
    withLocalStorage(storage, () => store.set(atoms.closeTutorial));
    const next = openTop(storage);

    // Assert
    expect(storage.items.has(TUTORIAL_SEEN_KEY)).toBe(true);
    expect(next.store.get(atoms.tutorialSeen)).toBe(true);
    expect(next.store.get(atoms.tutorialOpen)).toBe(false);
  });

  it("ほかの名前の印は、見たことにしない", () => {
    // Arrange
    const storage = new FakeStorage();
    storage.items.set("party-game:tutorial-seen:v0", "1");

    // Act
    const { store } = openTop(storage);

    // Assert
    expect(store.get(atoms.tutorialSeen)).toBe(false);
  });

  it("保存を切った端末でも投げず、閉じたあとはその画面のあいだ見たことにする", () => {
    // Arrange
    const storage = new FakeStorage({ blocked: true });
    const { store } = openTop(storage);

    // Act
    const before = store.get(atoms.tutorialSeen);
    withLocalStorage(storage, () => store.set(atoms.closeTutorial));
    const after = store.get(atoms.tutorialSeen);

    // Assert
    expect(before).toBe(false);
    expect(after).toBe(true);
  });

  it("保存を切った端末で閉じたら、トップを離れて戻っても（読み込み直すまで）開かない", () => {
    // Arrange
    const storage = new FakeStorage({ blocked: true });
    const store = createStore();
    const leave = withLocalStorage(storage, () =>
      store.sub(atoms.tutorialOpen, () => {
        // トップ
      }),
    );
    withLocalStorage(storage, () => store.set(atoms.closeTutorial));

    // Act
    leave();
    const back = withLocalStorage(storage, () =>
      store.sub(atoms.tutorialOpen, () => {
        // 戻ったトップ
      }),
    );
    const open = store.get(atoms.tutorialOpen);
    back();

    // Assert
    expect(open).toBe(false);
  });

  it("閉じると、読んでいる画面に1回知らせる。やめた画面には知らせない", () => {
    // Arrange
    const storage = new FakeStorage();
    const { store, heard } = openTop(storage);
    const gone = { count: 0 };
    const stop = store.sub(atoms.tutorialSeen, () => {
      gone.count += 1;
    });
    stop();

    // Act
    withLocalStorage(storage, () => store.set(atoms.closeTutorial));

    // Assert
    expect(heard.count).toBe(1);
    expect(gone.count).toBe(0);
  });

  it("トップを触ると、印は置かずに、読み込み直すまで見たことにして知らせる", () => {
    // Arrange
    const storage = new FakeStorage();
    const { store, heard } = openTop(storage);

    // Act
    withLocalStorage(storage, () => store.set(atoms.holdTutorial));
    const reloaded = openTop(storage);

    // Assert
    expect(store.get(atoms.tutorialSeen)).toBe(true);
    expect(heard.count).toBe(1);
    expect(storage.items.has(TUTORIAL_SEEN_KEY)).toBe(false);
    expect(reloaded.store.get(atoms.tutorialSeen)).toBe(false);
  });

  it("見たことになったあとに触ったり閉じたりしても、見たかどうかは変わらないので知らせない", () => {
    // Arrange
    const storage = new FakeStorage();
    const { store, heard } = openTop(storage);

    // Act
    withLocalStorage(storage, () => {
      store.set(atoms.holdTutorial);
      store.set(atoms.holdTutorial);
      store.set(atoms.closeTutorial);
    });

    // Assert
    expect(heard.count).toBe(1);
  });

  it("「アニメで見る」で開いたあとに閉じると、見た印を置いて閉じる", () => {
    // Arrange
    const storage = new FakeStorage();
    const { store } = openTop(storage);
    withLocalStorage(storage, () => store.set(atoms.holdTutorial));
    store.set(atoms.tutorialReplay, true);
    const opened = store.get(atoms.tutorialOpen);

    // Act
    withLocalStorage(storage, () => store.set(atoms.closeTutorial));

    // Assert
    expect(opened).toBe(true);
    expect(store.get(atoms.tutorialOpen)).toBe(false);
    expect(store.get(atoms.tutorialReplay)).toBe(false);
    expect(storage.items.has(TUTORIAL_SEEN_KEY)).toBe(true);
  });
});

describe("見たことの印の置き場所（tutorialSeenStorage）", () => {
  it("見たら「1」を置き（e2e の見た端末と同じ値）、見ていないことにすると消す", () => {
    // Arrange
    const storage = new FakeStorage();

    // Act
    const marked = withLocalStorage(storage, () => {
      tutorialSeenStorage.setItem(TUTORIAL_SEEN_KEY, true);
      return storage.items.get(TUTORIAL_SEEN_KEY);
    });
    withLocalStorage(storage, () => tutorialSeenStorage.setItem(TUTORIAL_SEEN_KEY, false));

    // Assert
    expect(marked).toBe("1");
    expect(storage.items.has(TUTORIAL_SEEN_KEY)).toBe(false);
  });

  it("外すと印を消す", () => {
    // Arrange
    const storage = new FakeStorage();
    storage.items.set(TUTORIAL_SEEN_KEY, "1");

    // Act
    const seen = withLocalStorage(storage, () => {
      tutorialSeenStorage.removeItem(TUTORIAL_SEEN_KEY);
      return tutorialSeenStorage.getItem(TUTORIAL_SEEN_KEY);
    });

    // Assert
    expect(seen).toBe(false);
  });

  it("保存を切った端末では、読んでも書いても外しても投げず、見ていないことにする", () => {
    // Arrange
    const storage = new FakeStorage({ blocked: true });

    // Act
    const seen = withLocalStorage(storage, () => {
      tutorialSeenStorage.setItem(TUTORIAL_SEEN_KEY, true);
      tutorialSeenStorage.setItem(TUTORIAL_SEEN_KEY, false);
      tutorialSeenStorage.removeItem(TUTORIAL_SEEN_KEY);
      return tutorialSeenStorage.getItem(TUTORIAL_SEEN_KEY);
    });

    // Assert
    expect(seen).toBe(false);
  });
});

/** 読めたときの部品（中身は見ない）。 */
function Shown(): null {
  return null;
}

describe("遊び方のアニメの部品の読み込み", () => {
  /** 部品を読む偽物。読むたびに数え、`results` を順に返す（尽きたら最後のものを返し続ける）。 */
  const loader = (...results: (ComponentType<TutorialProps> | null)[]) => {
    const calls = { count: 0 };
    const load = async () => {
      calls.count += 1;
      return results[Math.min(calls.count, results.length) - 1] ?? null;
    };
    return { calls, load };
  };
  /** 知らせを見ているトップの store。`fake` がなければ、部品を読む関数を入れない。 */
  const watched = (fake?: ReturnType<typeof loader>) => {
    const store = createStore();
    if (fake) store.set(atoms.tutorialLoader, { load: fake.load });
    const stop = store.sub(atoms.tutorialUnavailable, () => {
      // 知らせを見ている画面
    });
    return { store, stop };
  };

  it("「アニメで見る」で開いて読めなかったら知らせ、閉じたら知らせを消す", async () => {
    // Arrange
    const { store, stop } = watched(loader(null));

    // Act
    store.set(atoms.replayTutorial);
    const loading = store.get(atoms.tutorialUnavailable);
    const view = await store.get(atoms.tutorialView);
    const failed = store.get(atoms.tutorialUnavailable);
    store.set(atoms.closeTutorial);
    stop();

    // Assert
    expect(loading).toBe(false);
    expect(view).toBeNull();
    expect(failed).toBe(true);
    expect(store.get(atoms.tutorialUnavailable)).toBe(false);
  });

  it("読めたら、その部品を開き、知らせない", async () => {
    // Arrange
    const { store, stop } = watched(loader(Shown));

    // Act
    store.set(atoms.replayTutorial);
    const view = await store.get(atoms.tutorialView);
    const unavailable = store.get(atoms.tutorialUnavailable);
    const open = store.get(atoms.tutorialOpen);
    stop();

    // Assert
    expect(view).toBe(Shown);
    expect(unavailable).toBe(false);
    expect(open).toBe(true);
  });

  it("読めた部品は、閉じてから「アニメで見る」を押し直しても読み直さない", async () => {
    // Arrange
    const fake = loader(Shown);
    const { store, stop } = watched(fake);
    store.set(atoms.replayTutorial);
    await store.get(atoms.tutorialView);
    store.set(atoms.closeTutorial);

    // Act
    store.set(atoms.dismissTutorialFailure);
    store.set(atoms.replayTutorial);
    const view = await store.get(atoms.tutorialView);
    stop();

    // Assert
    expect(fake.calls.count).toBe(1);
    expect(view).toBe(Shown);
  });

  it("自動で開いて読めなかったときは、知らせない", async () => {
    // Arrange
    const { store, stop } = watched(loader(null));

    // Act
    const view = await store.get(atoms.tutorialView);
    const unavailable = store.get(atoms.tutorialUnavailable);
    stop();

    // Assert
    expect(view).toBeNull();
    expect(unavailable).toBe(false);
  });

  it("読んでいるあいだに「アニメで見る」を押し直しても、読み直さない", async () => {
    // Arrange
    const fake = loader(null);
    const { store, stop } = watched(fake);
    store.set(atoms.replayTutorial);
    const first = store.get(atoms.tutorialView);

    // Act
    store.set(atoms.replayTutorial);
    const again = store.get(atoms.tutorialView);
    await again;
    stop();

    // Assert
    expect(again).toBe(first);
    expect(fake.calls.count).toBe(1);
  });

  it("読めなかった部品は覚えておき、「アニメで見る」を押し直したら読み直す", async () => {
    // Arrange
    const fake = loader(null, Shown);
    const { store, stop } = watched(fake);
    store.set(atoms.replayTutorial);
    await store.get(atoms.tutorialView);

    // Act
    const kept = store.get(atoms.tutorialView);
    await kept;
    const countBefore = fake.calls.count;
    store.set(atoms.replayTutorial);
    const again = await store.get(atoms.tutorialView);
    stop();

    // Assert
    expect(countBefore).toBe(1);
    expect(fake.calls.count).toBe(2);
    expect(again).toBe(Shown);
  });

  it("押し直すと知らせをすぐ消し、読み直してもまた読めなければ出し直す", async () => {
    // Arrange
    const { store, stop } = watched(loader(null));
    store.set(atoms.replayTutorial);
    await store.get(atoms.tutorialView);
    const failed = store.get(atoms.tutorialUnavailable);

    // Act
    store.set(atoms.dismissTutorialFailure);
    const dismissed = store.get(atoms.tutorialUnavailable);
    store.set(atoms.replayTutorial);
    const loading = store.get(atoms.tutorialUnavailable);
    await store.get(atoms.tutorialView);
    const again = store.get(atoms.tutorialUnavailable);
    stop();

    // Assert
    expect(failed).toBe(true);
    expect(dismissed).toBe(false);
    expect(loading).toBe(false);
    expect(again).toBe(true);
  });

  it("初めて「アニメで見る」を押して（知らせを消してから開く）読めなかったら、知らせる", async () => {
    // Arrange
    const fake = loader(null);
    const { store, stop } = watched(fake);

    // Act
    store.set(atoms.dismissTutorialFailure);
    store.set(atoms.replayTutorial);
    await store.get(atoms.tutorialView);
    const unavailable = store.get(atoms.tutorialUnavailable);
    stop();

    // Assert
    expect(fake.calls.count).toBe(1);
    expect(unavailable).toBe(true);
  });

  it("自動で開いて読めなかったあと、「アニメで見る」を1回押せば読み直し、また読めなければ知らせる", async () => {
    // Arrange
    const fake = loader(null);
    const { store, stop } = watched(fake);
    await store.get(atoms.tutorialView);

    // Act
    store.set(atoms.dismissTutorialFailure);
    store.set(atoms.replayTutorial);
    await store.get(atoms.tutorialView);
    const unavailable = store.get(atoms.tutorialUnavailable);
    stop();

    // Assert
    expect(fake.calls.count).toBe(2);
    expect(unavailable).toBe(true);
  });

  it("部品を読む関数を入れる前に開いたら、読めなかったことにする", async () => {
    // Act
    const view = await createStore().get(atoms.tutorialView);

    // Assert
    expect(view).toBeNull();
  });

  it("部品を読む関数がないまま「アニメで見る」を押し直しても、読めなかった知らせをまた出す（押しても何も起きないままにしない）", async () => {
    // Arrange
    const { store, stop } = watched();
    store.set(atoms.replayTutorial);
    await store.get(atoms.tutorialView);
    const first = store.get(atoms.tutorialUnavailable);

    // Act
    store.set(atoms.dismissTutorialFailure);
    store.set(atoms.replayTutorial);
    await store.get(atoms.tutorialView);
    const again = store.get(atoms.tutorialUnavailable);
    stop();

    // Assert
    expect(first).toBe(true);
    expect(again).toBe(true);
  });

  it("部品を読む関数を入れる前に読んでも、入れたあと読めた部品は、押し直しても読み直さない", async () => {
    // Arrange
    const fake = loader(Shown);
    const store = createStore();
    const before = await store.get(atoms.tutorialView);
    store.set(atoms.tutorialLoader, { load: fake.load });
    const loaded = await store.get(atoms.tutorialView);

    // Act
    store.set(atoms.replayTutorial);
    const again = await store.get(atoms.tutorialView);

    // Assert
    expect(before).toBeNull();
    expect(loaded).toBe(Shown);
    expect(again).toBe(Shown);
    expect(fake.calls.count).toBe(1);
  });

  it("読んでいるあいだに読む関数が替わり、古い読み込みがあとから読めずに終わっても、新しく読めた部品を読み直さない", async () => {
    // Arrange
    const slow = Promise.withResolvers<ComponentType<TutorialProps> | null>();
    const fake = loader(Shown);
    const store = createStore();
    store.set(atoms.tutorialLoader, { load: async () => slow.promise });
    const old = store.get(atoms.tutorialView);
    store.set(atoms.tutorialLoader, { load: fake.load });
    const loaded = await store.get(atoms.tutorialView);
    slow.resolve(null);
    await old;

    // Act
    store.set(atoms.replayTutorial);
    const again = await store.get(atoms.tutorialView);

    // Assert
    expect(loaded).toBe(Shown);
    expect(again).toBe(Shown);
    expect(fake.calls.count).toBe(1);
  });

  it("トップを離れると「アニメで見る」で開いたことを下ろし、戻っても開き直さない", () => {
    // Arrange
    const store = createStore();
    store.set(atoms.tutorialLoader, { load: loader(null).load });
    const stop = store.sub(atoms.tutorialOpen, () => {
      // トップ
    });
    store.set(atoms.replayTutorial);
    const opened = store.get(atoms.tutorialReplay);

    // Act
    stop();
    const back = store.sub(atoms.tutorialOpen, () => {
      // 戻ったトップ
    });
    const replay = store.get(atoms.tutorialReplay);
    back();

    // Assert
    expect(opened).toBe(true);
    expect(replay).toBe(false);
  });
});

/** 初めての端末のトップを、`page` のページで開く（動き出して読み始める）。 */
function openTopOn(page: FakeHomePage): ReturnType<typeof createStore> {
  const storage = new FakeStorage();
  const store = createStore();
  store.set(atoms.homePage, page);
  withLocalStorage(storage, () =>
    store.sub(atoms.tutorialSeen, () => {
      // トップ
    }),
  );
  return store;
}

describe("動き出す前に触ったトップ", () => {
  it("部屋番号を打っていたら、初めての端末でも自動で開かない", () => {
    // Act
    const store = openTopOn(new FakeHomePage({ field: "04" }));

    // Assert
    expect(store.get(atoms.tutorialOpen)).toBe(false);
  });

  it("入力欄などに入力の的があったら、初めての端末でも自動で開かない", () => {
    // Act
    const store = openTopOn(new FakeHomePage({ focused: true }));

    // Assert
    expect(store.get(atoms.tutorialOpen)).toBe(false);
  });

  it("数字でない字だけを打っていたら、欄を先にそろえて字が消えても自動で開かない", () => {
    // Arrange
    const page = new FakeHomePage({ field: "abc" });
    const store = createStore();
    store.set(atoms.homePage, page);
    store.sub(atoms.homeCode, () => {
      // 部屋番号の欄が、遊び方のアニメより先に読み始める
    });

    // Act
    withLocalStorage(new FakeStorage(), () =>
      store.sub(atoms.tutorialSeen, () => {
        // トップ
      }),
    );

    // Assert
    expect(page.field).toBe("");
    expect(store.get(atoms.tutorialOpen)).toBe(false);
  });

  it("何も打っていなければ、欄が先に読み始めても、初めての端末では自動で開く", () => {
    // Arrange
    const store = createStore();
    store.set(atoms.homePage, new FakeHomePage());
    store.sub(atoms.homeCode, () => {
      // 部屋番号の欄が、遊び方のアニメより先に読み始める
    });

    // Act
    withLocalStorage(new FakeStorage(), () =>
      store.sub(atoms.tutorialSeen, () => {
        // トップ
      }),
    );

    // Assert
    expect(store.get(atoms.tutorialOpen)).toBe(true);
  });

  it("何も触っていなければ、初めての端末では自動で開く", () => {
    // Act
    const store = openTopOn(new FakeHomePage());

    // Assert
    expect(store.get(atoms.tutorialOpen)).toBe(true);
  });
});

describe("トップの部屋番号の欄", () => {
  it("トップを開く前は空", () => {
    // Act
    const code = createStore().get(atoms.homeCode);

    // Assert
    expect(code).toBe("");
  });

  it("動き出す前に欄に打った番号を拾い、数字でない文字を落として欄もそろえる", () => {
    // Arrange
    const page = new FakeHomePage({ field: "０4a21" });
    const store = createStore();
    store.set(atoms.homePage, page);

    // Act
    store.sub(atoms.homeCode, () => {
      // トップ
    });

    // Assert
    expect(store.get(atoms.homeCode)).toBe("0421");
    expect(page.field).toBe("0421");
  });

  it("トップを離れたら空に戻す", () => {
    // Arrange
    const page = new FakeHomePage();
    const store = createStore();
    store.set(atoms.homePage, page);
    const leave = store.sub(atoms.homeCode, () => {
      // トップ
    });
    store.set(atoms.homeCode, "0421");
    page.field = "0421";

    // Act
    leave();

    // Assert
    expect(store.get(atoms.homeCode)).toBe("");
  });

  it("動き出す前に4桁打っていたら、読み始めたときにそのルームを先にのぞく", () => {
    // Arrange
    const preloader = new FakePreloader();
    const store = createStore();
    store.set(atoms.homePage, new FakeHomePage({ field: "0421" }));
    store.set(atoms.roomPreloader, preloader);

    // Act
    store.sub(atoms.homeCode, () => {
      // トップ
    });

    // Assert
    expect(preloader.codes).toEqual(["0421"]);
  });

  it("4桁そろうたびにそのルームを先にのぞき、同じ番号のままなら のぞき直さない", () => {
    // Arrange
    const preloader = new FakePreloader();
    const store = createStore();
    store.set(atoms.roomPreloader, preloader);

    // Act
    for (const input of ["042", "0421", "0421x", "042", "0422"]) store.set(atoms.homeCode, input);

    // Assert
    expect(preloader.codes).toEqual(["0421", "0422"]);
  });

  it("4桁そろったら、先にのぞく部屋番号を返す", () => {
    // Arrange
    const store = createStore();

    // Act
    const early = store.set(atoms.homeCode, "042");
    const full = store.set(atoms.homeCode, "0421");

    // Assert
    expect(early).toBeNull();
    expect(full).toBe("0421");
    expect(store.get(atoms.homeCode)).toBe("0421");
  });
});
