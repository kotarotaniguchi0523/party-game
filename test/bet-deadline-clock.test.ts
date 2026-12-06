import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import * as atoms from "../src/client/atoms";
import { bettingView, roomStore } from "./room-store";

// 締切時刻を過ぎたタップは、サーバーの締め切りが届く前でも端末で止める（要件の例外12）。
// 端末の時計はサーバーの時計とずれるので、局面に付いてくるサーバーの時刻との差で直してから比べる。
// 時計は外の境界なので、Vitest の偽の時計で決まった時刻にする

const T0 = Date.UTC(2026, 11, 6, 12, 0, 0);

beforeEach(() => {
  vi.useFakeTimers({ now: T0 });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("締切時刻ちょうど", () => {
  it("締切時刻の 1 ミリ秒前は置け、締切時刻ちょうどからは置けない", () => {
    // Arrange
    const { store, sent } = roomStore({ ...bettingView, deadline: T0 + 1000 });

    // Act
    vi.setSystemTime(T0 + 999);
    const before = store.set(atoms.placeBet, "w1");
    vi.setSystemTime(T0 + 1000);
    const at = store.set(atoms.placeBet, "w1");

    // Assert
    expect(before).not.toBeNull();
    expect(at).toBeNull();
    expect(sent).toHaveLength(1);
  });
});

describe("サーバーの時計とのずれ", () => {
  it("サーバーの時計が5秒進んでいれば、端末の時計でまだ3秒前でも締切を過ぎている", () => {
    // Arrange: サーバーの時刻は端末の時刻 + 5 秒。締切は端末の時計で 3 秒後
    const { store, sent } = roomStore(null);
    store.set(atoms.receive, {
      type: "room.snapshot",
      serverNow: T0 + 5000,
      view: { ...bettingView, deadline: T0 + 3000 },
    });

    // Act
    const placed = store.set(atoms.placeBet, "w1");

    // Assert
    expect(atoms.serverNow(store.get(atoms.clockOffset))).toBe(T0 + 5000);
    expect(placed).toBeNull();
    expect(sent).toEqual([]);
  });
});
