/**
 * 端末の設定の atom（src/client/device-atoms.ts）。端末の matchMedia を偽物にして、本物の store で読む。
 */
import { createStore } from "jotai/vanilla";
import { describe, expect, it } from "vite-plus/test";
import * as atoms from "../src/client/device-atoms";
import { fakeMedia, withMedia } from "./fakes";

describe("動きを減らす（reducedMotion）", () => {
  it("事前生成（端末に聞けない）では、見張り始めても投げず、動きを減らさない", () => {
    // Arrange
    const store = createStore();

    // Act
    const stop = store.sub(atoms.reducedMotion, () => {
      // 見張るだけ
    });
    const reduced = store.get(atoms.reducedMotion);
    stop();

    // Assert
    expect(reduced).toBe(false);
  });

  it("見張る前は、読むときに端末に聞く", () => {
    // Arrange
    const media = fakeMedia(true);

    // Act
    const reduced = withMedia(media, () => createStore().get(atoms.reducedMotion));

    // Assert
    expect(reduced).toBe(true);
    expect(media.asked).toEqual(["(prefers-reduced-motion: reduce)"]);
  });

  it("見張っているあいだに設定を変えたら知らせ、やめたら端末の知らせを聞かない", () => {
    // Arrange
    const media = fakeMedia(false);
    const store = createStore();
    let heard = 0;
    const stop = withMedia(media, () =>
      store.sub(atoms.reducedMotion, () => {
        heard += 1;
      }),
    );

    // Act
    media.set(true);
    const reduced = store.get(atoms.reducedMotion);
    stop();

    // Assert
    expect(reduced).toBe(true);
    expect(heard).toBe(1);
    expect(media.listeners.size).toBe(0);
  });

  it("見張る前に読んでから設定を変えても、見張り始めたら新しい設定を読む", () => {
    // Arrange
    const media = fakeMedia(false);
    const store = createStore();
    const before = withMedia(media, () => store.get(atoms.reducedMotion));
    media.set(true);

    // Act
    const stop = withMedia(media, () =>
      store.sub(atoms.reducedMotion, () => {
        // 見張るだけ
      }),
    );
    const reduced = store.get(atoms.reducedMotion);
    stop();

    // Assert
    expect(before).toBe(false);
    expect(reduced).toBe(true);
  });
});

describe("ルームの入口の入力", () => {
  it("ニックネームは空から始め、入口を離れたら空に戻す", () => {
    // Arrange
    const store = createStore();
    const before = store.get(atoms.joinNickname);
    const leave = store.sub(atoms.joinNickname, () => {
      // 入口
    });
    store.set(atoms.joinNickname, "アリス");

    // Act
    leave();

    // Assert
    expect(before).toBe("");
    expect(store.get(atoms.joinNickname)).toBe("");
  });
});

describe("最終結果の演出", () => {
  it("紙吹雪は終わっていないところから始め（受け皿は紙吹雪を待つ）、最終結果の画面を離れたら戻す", () => {
    // Arrange
    const store = createStore();
    const before = store.get(atoms.finaleSettled);
    const leave = store.sub(atoms.finaleSettled, () => {
      // 最終結果の画面
    });
    store.set(atoms.finaleSettled, true);

    // Act
    leave();

    // Assert
    expect(before).toBe(false);
    expect(store.get(atoms.finaleSettled)).toBe(false);
  });
});
