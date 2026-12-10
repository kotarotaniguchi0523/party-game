import { describe, expect, it } from "vite-plus/test";
import * as atoms from "../src/client/atoms";
import { releaseRoomStore, retainRoomStore, roomStoreFor } from "../src/client/room-store";

describe("ルームの store（src/client/room-store.ts の roomStoreFor）", () => {
  it("同じ参加証なら、参加証を作り直しても同じ store を返す（描き直しでつなぎ直さない）", () => {
    // Arrange
    const first = roomStoreFor({ memberId: "m1", token: "same-token" });

    // Act
    const again = roomStoreFor({ memberId: "m1", token: "same-token" });

    // Assert
    expect(again).toBe(first);
  });

  it("別の参加証なら、新しいメンバーの store を作り直す", () => {
    // Arrange
    const before = roomStoreFor({ memberId: "m1", token: "token-a" });

    // Act
    const after = roomStoreFor({ memberId: "m2", token: "token-b" });

    // Assert
    expect(after).not.toBe(before);
    expect(after.get(atoms.myId)).toBe("m2");
    expect(before.get(atoms.myId)).toBe("m1");
  });

  it("画面を離れたあとに同じ参加証で戻ったら、前の局面のない新しい store から始める", () => {
    // Arrange
    const before = roomStoreFor({ memberId: "m1", token: "back-token" });
    retainRoomStore(before);
    releaseRoomStore(before);

    // Act
    const after = roomStoreFor({ memberId: "m1", token: "back-token" });

    // Assert
    expect(after).not.toBe(before);
    expect(after.get(atoms.myId)).toBe("m1");
  });

  it("離れてすぐ同じ store でつなぎ直したら（開発中の effect の2回目）、その store を使い続ける", () => {
    // Arrange
    const store = roomStoreFor({ memberId: "m1", token: "strict-token" });
    retainRoomStore(store);
    releaseRoomStore(store);

    // Act
    retainRoomStore(store);
    const again = roomStoreFor({ memberId: "m1", token: "strict-token" });

    // Assert
    expect(again).toBe(store);
  });
});
