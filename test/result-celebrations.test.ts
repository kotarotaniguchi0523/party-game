import { describe, expect, it } from "vite-plus/test";
import * as atoms from "../src/client/atoms";
import type { RoomView } from "../src/shared/protocol";
import { bettingView, roomStore } from "./room-store";

// 開示の演出（fanfare）と最終結果の演出（finale）は、その局面に進んだのを受けたときに1回だけ出す。
// デモから戻ったとき、読み込み直し、同じ局面の受け直しでは繰り返さない。つなぎ直したら次の曲まで進んでいたときは、その曲の分を出す

const locked: RoomView = { ...bettingView, phase: "locked", deadline: null };
const revealed = (played: number, songId = "s1"): RoomView => ({
  ...bettingView,
  version: 10 + played,
  phase: "revealed",
  deadline: null,
  songId,
  played,
  answers: ["w1"],
});
const finished: RoomView = { ...bettingView, version: 20, phase: "finished", songId: null, deadline: null, played: 1 };

describe("開示の演出", () => {
  it("デモを開いて閉じ、同じ結果の画面に戻っても、もう一度は出さない", () => {
    // Arrange
    const { store, snapshot } = roomStore(locked);
    snapshot(revealed(1));
    const first = store.get(atoms.fanfare);

    // Act
    snapshot({ ...revealed(1), demo: { phase: "practicing", coins: { t1: 1000, t2: 1000 }, bets: [] } });
    snapshot(revealed(1));

    // Assert
    expect(first).toBe(true);
    expect(store.get(atoms.fanfare)).toBe(false);
  });

  it("結果の画面でつなぎ直したら次の曲の開示まで進んでいたときは、その曲の演出を出す", () => {
    // Arrange
    const { store, snapshot, reconnect } = roomStore(locked);
    snapshot(revealed(1));

    // Act
    reconnect(revealed(2, "s2"));

    // Assert
    expect(store.get(atoms.fanfare)).toBe(true);
  });
});

describe("最終結果の演出", () => {
  it("最終結果に進む前は、局面が進んでも出さない", () => {
    // Arrange
    const { store, snapshot } = roomStore(bettingView);

    // Act
    snapshot(locked);
    snapshot(revealed(1));

    // Assert
    expect(store.get(atoms.finale)).toBe(false);
  });

  it("最終結果の画面で読み込み直したら、そのあとに最終結果の局面をもう一度受けても出さない", () => {
    // Arrange
    const { store, reconnect } = roomStore(finished);

    // Act
    reconnect(finished);

    // Assert
    expect(store.get(atoms.finale)).toBe(false);
  });

  it("最終結果に進んで出したあと、最終結果の局面をもう一度受けても止めない", () => {
    // Arrange
    const { store, snapshot, reconnect } = roomStore(revealed(1));
    snapshot(finished);

    // Act
    reconnect(finished);

    // Assert
    expect(store.get(atoms.finale)).toBe(true);
  });
});
