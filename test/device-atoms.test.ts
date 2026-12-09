/**
 * 端末の設定の atom（src/client/device-atoms.ts）。端末の matchMedia を偽物にして、本物の store で読む。
 */
import { createStore } from "jotai/vanilla";
import { describe, expect, it } from "vite-plus/test";
import * as atoms from "../src/client/device-atoms";

describe("動きを減らす（reducedMotion）", () => {
  /**
   * 端末の「動きを減らす」の偽物。`set` で切り替えると、change を聞いている相手に知らせる。聞かれた条件は `asked` に残す
   * （「動きを減らす」の条件のときだけ `initial` を返し、ほかの条件には当てはまらない）。
   */
  function fakeMedia(initial: boolean) {
    const listeners = new Set<() => void>();
    const asked: string[] = [];
    const query = {
      matches: initial,
      addEventListener: (type: string, listener: () => void) => {
        if (type === "change") listeners.add(listener);
      },
      removeEventListener: (type: string, listener: () => void) => {
        if (type === "change") listeners.delete(listener);
      },
    };
    return {
      query,
      asked,
      listeners,
      set: (matches: boolean) => {
        query.matches = matches;
        for (const listener of listeners) listener();
      },
    };
  }

  /** `media` を端末の matchMedia にして `act` を流す。 */
  function withMedia<T>(media: ReturnType<typeof fakeMedia>, act: () => T): T {
    const real = Object.getOwnPropertyDescriptor(globalThis, "matchMedia");
    Object.defineProperty(globalThis, "matchMedia", {
      value: (condition: string) => {
        media.asked.push(condition);
        return condition === "(prefers-reduced-motion: reduce)" ? media.query : { ...media.query, matches: false };
      },
      configurable: true,
      writable: true,
    });
    try {
      return act();
    } finally {
      if (real) Object.defineProperty(globalThis, "matchMedia", real);
      else Reflect.deleteProperty(globalThis, "matchMedia");
    }
  }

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
