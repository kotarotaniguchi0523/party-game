import { describe, expect, it } from "vite-plus/test";
import { bettingRoom, place, undoChip } from "./fixtures";

// チップを外したことの知らせ（bet.applied）は、外したチップのチームと、そのチームの外したあとの残高を全員に送る

describe("取り消しの知らせ", () => {
  it("ほかのチームのチップが先に置かれていても、外したチップのチームと残高を知らせる", () => {
    // Arrange: ボブ（t2）が先に置き、アリス（t1）があとから置く
    const room = bettingRoom();
    const { core, alice, bob } = room;
    core.handle(bob, place("b:1", "a-tears", 50));
    core.handle(alice, place("a:1", "a-summer", 100));

    // Act
    const out = core.handle(alice, undoChip("a:2", "a:1"));

    // Assert
    expect(out).toEqual([
      {
        to: "all",
        message: {
          type: "bet.applied",
          op: { kind: "undo", opId: "a:2", target: "a:1" },
          teamId: "t1",
          coins: 1000,
          demo: false,
        },
      },
    ]);
  });
});
