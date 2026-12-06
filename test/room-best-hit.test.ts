import { describe, expect, it } from "vite-plus/test";
import { bettingRoom, lock, place } from "./fixtures";

// 最終結果の「最高の的中」は、当たった中でいちばんオッズが高かったワード（要件の最終結果）。置いた順には寄らない

describe("最高の的中", () => {
  it("1曲で2つのワードを当てたら、あとから置いた低いオッズではなく、高いオッズのほうを出す", () => {
    // Arrange: 曲A1 の答えは 自転車（14倍）と 夏（2.2倍）。自転車を先に、夏をあとに置く
    const room = bettingRoom({ initialCoins: 1000, songCount: 5, betSeconds: 20 });
    const { core, alice, bob, go } = room;
    core.handle(alice, place("a:1", "a-bike", 10));
    core.handle(bob, place("b:1", "a-summer", 100));
    lock(room);
    go({ kind: "reveal" });

    // Act
    go({ kind: "end" });

    // Assert
    expect(core.view().final?.bestHit).toEqual({ teamId: "t1", artistId: "artist-a", wordId: "a-bike", odds: 14 });
  });
});
