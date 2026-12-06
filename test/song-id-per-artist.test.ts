import { describe, expect, it } from "vite-plus/test";
import type { Dataset } from "../src/shared/dataset";
import { DEFAULT_SETTINGS } from "../src/shared/rules";
import { createRoom, hostGo, joinAs, lock } from "./fixtures";

// 流した曲は歌手ごとに覚える。曲の ID はデータセットの中でだけ重ならないので（src/data の2つは、どちらも s001 から始まる）、
// ほかの歌手の同じ ID の曲は、まだ流していない曲として選べる

const artist = (id: string): Dataset => ({
  schemaVersion: 1,
  artist: { id, name: id },
  words: [{ id: `${id}-w`, text: "夏", odds: 2 }],
  songs: [
    { id: "s001", title: `${id} の1曲目`, answers: [`${id}-w`] },
    { id: "s002", title: `${id} の2曲目`, answers: [] },
  ],
});

/** 歌手X の s001 を開示まで進めたルーム。 */
function afterFirstSong() {
  const room = createRoom(DEFAULT_SETTINGS, [artist("artist-x"), artist("artist-y")]);
  const alice = joinAs(room.core, "アリス", "t1");
  joinAs(room.core, "ボブ", "t2");
  const go = hostGo(room.core, alice);
  go({ kind: "startGame" });
  go({ kind: "changeArtist", artistId: "artist-x" });
  go({ kind: "showTitle", songId: "s001" });
  go({ kind: "betStart" });
  lock(room);
  go({ kind: "reveal" });
  return { ...room, go };
}

describe("ほかの歌手の同じ ID の曲", () => {
  it("歌手を替えれば、流した曲と同じ ID の曲を選べる", () => {
    // Arrange
    const { core, go } = afterFirstSong();
    go({ kind: "changeArtist", artistId: "artist-y" });

    // Act
    const replies = go({ kind: "showTitle", songId: "s001" });

    // Assert
    expect(replies.at(-1)!.message).toEqual({ type: "admin.accepted" });
    expect(core.view()).toMatchObject({ phase: "titleShown", artistId: "artist-y", songId: "s001" });
  });

  it("流した歌手に戻せば、その曲はもう選べない", () => {
    // Arrange
    const { core, go } = afterFirstSong();
    go({ kind: "changeArtist", artistId: "artist-y" });
    go({ kind: "changeArtist", artistId: "artist-x" });

    // Act
    const replies = go({ kind: "showTitle", songId: "s001" });

    // Assert
    expect(replies.at(-1)!.message).toMatchObject({ type: "admin.rejected", reason: "invalid" });
    expect(core.view()).toMatchObject({ phase: "waiting", artistId: "artist-x" });
  });
});
