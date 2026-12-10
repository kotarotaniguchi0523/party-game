/**
 * 遊び方のアニメの中の再生の atom（src/client/tutorial-playback-atoms.ts）。進め方そのものは tutorial.test.ts の
 * reducePlayback で確かめ、ここでは atom がそれを通すことと、開くたびの store で頭から始まることを確かめる。
 */
import { describe, expect, it } from "vite-plus/test";
import { createStore } from "jotai/vanilla";
import * as atoms from "../src/client/tutorial-playback-atoms";
import { reducePlayback, TUTORIAL_STEPS } from "../src/client/tutorial";
import { FakeTicker } from "./fakes";

describe("再生の atom", () => {
  it("音は、開いた画面が決めるまで鳴らさない", () => {
    // Act
    const audible = createStore().get(atoms.tutorialAudible);

    // Assert
    expect(audible).toBe(false);
  });

  it("書くと reducePlayback で進める（開くたびの store で、最初のコマから始める）", () => {
    // Arrange
    const store = createStore();
    const start = store.get(atoms.playback);

    // Act
    store.set(atoms.playback, { type: "go", step: 2, now: start.since + 10 });

    // Assert
    expect(start.step).toBe(0);
    expect(store.get(atoms.playback)).toEqual(reducePlayback(start, { type: "go", step: 2, now: start.since + 10 }));
  });

  it("測り直すと、いまのコマをその時刻から測り、頭から見せ直さない（コマも run もそのまま）", () => {
    // Arrange
    const store = createStore();
    const { since } = store.get(atoms.playback);
    store.set(atoms.playback, { type: "go", step: 1, now: since + 5 });
    const shown = store.get(atoms.playback);

    // Act
    store.set(atoms.startPlaybackAt, since + 300);

    // Assert
    expect(store.get(atoms.playback)).toEqual({ ...shown, since: since + 300 });
  });
});

/** 偽の時計とタイマーで開いた、再生の store。`still` は「動きを減らす」の端末か。 */
function openWith(still: boolean): { store: ReturnType<typeof createStore>; ticker: FakeTicker } {
  const ticker = new FakeTicker();
  const store = createStore();
  store.set(atoms.device, { now: ticker.read, wait: ticker.wait, still: () => still });
  return { store, ticker };
}

describe("再生のタイマー", () => {
  it("画面が読んでいるあいだは、コマの時間が来たら次のコマへ進む", () => {
    // Arrange
    const { store, ticker } = openWith(false);
    store.sub(atoms.playback, () => {
      // 画面が読んでいる
    });

    // Act
    ticker.advance(TUTORIAL_STEPS[0]!.ms);

    // Assert
    expect(store.get(atoms.playback).step).toBe(1);
  });

  it("最初のコマは、画面が読み始めたときから測る（それまでに経った時間は数えない）", () => {
    // Arrange
    const { store, ticker } = openWith(false);
    store.get(atoms.playback);
    ticker.advance(1000);

    // Act
    store.sub(atoms.playback, () => {
      // 画面が読んでいる
    });
    ticker.advance(TUTORIAL_STEPS[0]!.ms - 1);

    // Assert
    expect(store.get(atoms.playback).step).toBe(0);
  });

  it("進んだコマでも、そのコマの時間が来たらまた次へ進む", () => {
    // Arrange
    const { store, ticker } = openWith(false);
    store.sub(atoms.playback, () => {
      // 画面が読んでいる
    });

    // Act
    ticker.advance(TUTORIAL_STEPS[0]!.ms);
    ticker.advance(TUTORIAL_STEPS[1]!.ms);

    // Assert
    expect(store.get(atoms.playback).step).toBe(2);
  });

  it("画面が読んでいなければ、書いてもタイマーを置かず、時間が来ても進まない", () => {
    // Arrange
    const { store, ticker } = openWith(false);

    // Act
    store.set(atoms.playback, { type: "go", step: 1, now: ticker.now });
    ticker.advance(TUTORIAL_STEPS[1]!.ms);

    // Assert
    expect(ticker.running).toBe(0);
    expect(store.get(atoms.playback).step).toBe(1);
  });

  it("画面が読み終えたら、タイマーを止める", () => {
    // Arrange
    const { store, ticker } = openWith(false);
    const unsubscribe = store.sub(atoms.playback, () => {
      // 画面が読んでいる
    });

    // Act
    unsubscribe();
    ticker.advance(TUTORIAL_STEPS[0]!.ms);

    // Assert
    expect(ticker.running).toBe(0);
    expect(store.get(atoms.playback).step).toBe(0);
  });

  it("コマを移ると、前のコマのタイマーを止めて、いまのコマのタイマーを1つだけ置く", () => {
    // Arrange
    const { store, ticker } = openWith(false);
    store.sub(atoms.playback, () => {
      // 画面が読んでいる
    });

    // Act
    store.set(atoms.goTo, { step: 2, still: false });

    // Assert
    expect(ticker.running).toBe(1);
  });

  it("「動きを減らす」の端末では、止めて開き、時間が来ても進まない", () => {
    // Arrange
    const { store, ticker } = openWith(true);
    store.sub(atoms.playback, () => {
      // 画面が読んでいる
    });

    // Act
    ticker.advance(TUTORIAL_STEPS[0]!.ms);

    // Assert
    expect(store.get(atoms.playback).holds).toEqual(["user"]);
    expect(store.get(atoms.playback).step).toBe(0);
  });

  it("「動きを減らす」でない端末では、止めずに開く", () => {
    // Act
    const { store } = openWith(false);

    // Assert
    expect(store.get(atoms.playback).holds).toEqual([]);
  });
});

describe("読み上げ", () => {
  it("開いたときのコマは読み上げない（ダイアログの説明として読む）", () => {
    // Act
    const { store } = openWith(false);

    // Assert
    expect(store.get(atoms.spoken)).toBe(false);
  });

  it("ボタンを押さずに止まったら、読み上げない", () => {
    // Arrange
    const { store, ticker } = openWith(false);

    // Act
    store.set(atoms.playback, { type: "hold", hold: "user", now: ticker.now });

    // Assert
    expect(store.get(atoms.spoken)).toBe(false);
  });

  it("ボタンを押して止めたら、読み上げる", () => {
    // Arrange
    const { store, ticker } = openWith(false);

    // Act
    store.set(atoms.press);
    store.set(atoms.playback, { type: "hold", hold: "user", now: ticker.now });

    // Assert
    expect(store.get(atoms.spoken)).toBe(true);
  });

  it("次へで移ったコマは読み上げ、時間が来て次へ進んだら読み上げない", () => {
    // Arrange
    const { store, ticker } = openWith(false);
    store.sub(atoms.playback, () => {
      // 画面が読んでいる
    });
    store.set(atoms.goTo, { step: 1, still: false });
    const afterStep = store.get(atoms.spoken);

    // Act
    ticker.advance(TUTORIAL_STEPS[1]!.ms);

    // Assert
    expect(afterStep).toBe(true);
    expect(store.get(atoms.playback).step).toBe(2);
    expect(store.get(atoms.spoken)).toBe(false);
  });
});

describe("次へ、戻る", () => {
  it("押したので、音を鳴らせるようにする", () => {
    // Arrange
    const { store } = openWith(false);

    // Act
    store.set(atoms.goTo, { step: 1, still: false });

    // Assert
    expect(store.get(atoms.tutorialAudible)).toBe(true);
  });

  it("「動きを減らす」の端末でも、ボタンで止めていなければ、飛んだ先は再生する", () => {
    // Arrange
    const { store } = openWith(false);

    // Act
    store.set(atoms.goTo, { step: 1, still: true });

    // Assert
    expect(store.get(atoms.playback).holds).toEqual([]);
  });

  it("「動きを減らす」の端末でボタンで止めていたら、飛んだ先でも止め直す", () => {
    // Arrange
    const { store, ticker } = openWith(false);
    store.set(atoms.playback, { type: "hold", hold: "user", now: ticker.now });

    // Act
    store.set(atoms.goTo, { step: 1, still: true });

    // Assert
    expect(store.get(atoms.playback).holds).toEqual(["user"]);
  });

  it("「動きを減らす」でない端末では、ボタンで止めていても、飛んだ先は再生する", () => {
    // Arrange
    const { store, ticker } = openWith(false);
    store.set(atoms.playback, { type: "hold", hold: "user", now: ticker.now });

    // Act
    store.set(atoms.goTo, { step: 1, still: false });

    // Assert
    expect(store.get(atoms.playback).holds).toEqual([]);
  });
});
