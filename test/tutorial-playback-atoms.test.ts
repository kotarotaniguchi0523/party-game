/**
 * 遊び方のアニメの中の再生の atom（src/client/tutorial-playback-atoms.ts）。進め方そのものは tutorial.test.ts の
 * reducePlayback で確かめ、ここでは atom がそれを通すことと、開くたびの store で頭から始まることを確かめる。
 */
import { describe, expect, it } from "vite-plus/test";
import { createStore } from "jotai/vanilla";
import * as atoms from "../src/client/tutorial-playback-atoms";
import { reducePlayback } from "../src/client/tutorial";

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
