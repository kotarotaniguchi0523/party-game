import { describe, expect, it } from "vite-plus/test";
import { DEFAULT_SETTINGS, DEMO_COINS } from "../src/shared/rules";
import { createRoom, hostGo, joinAs, lock, place } from "./fixtures";

// 開示から入ったデモの中で開示を取り消しても（例外45）、デモ（練習）の残高と賭けはそのまま。
// 練習用のコインを配り直すのは、チームを足したとき（決定18）とやり直しのときだけ

describe("デモの中の開示の取り消し", () => {
  it("最後のチームの練習の残高も、取り消しの前のまま", () => {
    // Arrange: 最後のチーム（t3）にもメンバーを入れ、開示から入ったデモで t3 が練習のチップを置く
    const room = createRoom(DEFAULT_SETTINGS);
    const { core } = room;
    const alice = joinAs(core, "アリス", "t1");
    const carol = joinAs(core, "キャロル", "t3");
    const go = hostGo(core, alice);
    go({ kind: "startGame" });
    go({ kind: "changeArtist", artistId: "artist-a" });
    go({ kind: "showTitle", songId: "a1" });
    go({ kind: "betStart" });
    lock(room);
    go({ kind: "reveal" });
    go({ kind: "demoStart" });
    core.handle(carol, place("c:1", "d8", 100));
    const before = core.view().demo;

    // Act
    go({ kind: "undo" });

    // Assert
    expect(core.view().phase).toBe("locked");
    expect(core.view().demo).toEqual(before);
    expect(core.view().demo?.coins.t3).toBe(DEMO_COINS - 100);
  });
});
