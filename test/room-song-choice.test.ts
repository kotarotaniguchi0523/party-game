import { describe, expect, it } from "vite-plus/test";
import { bettingRoom, lock } from "./fixtures";

// 曲名を出せるのは、選んでいる歌手のまだ流していない曲だけ（要件の曲の選択）

describe("流した曲", () => {
  it("開示まで済んだ曲は次の曲に選べず、まだ流していない曲は選べる", () => {
    // Arrange: 曲A1 を開示まで進める
    const room = bettingRoom();
    const { core, go } = room;
    lock(room);
    go({ kind: "reveal" });

    // Act
    const again = go({ kind: "nextSong", songId: "a1" });
    const afterRefusal = core.view().songId;
    const next = go({ kind: "nextSong", songId: "a2" });

    // Assert
    expect(again.at(-1)!.message).toMatchObject({ type: "admin.rejected", reason: "invalid" });
    expect(afterRefusal).toBe("a1");
    expect(next.at(-1)!.message).toEqual({ type: "admin.accepted" });
    expect(core.view()).toMatchObject({ phase: "titleShown", songId: "a2", playedSongIds: ["a1"] });
  });
});
