import { describe, expect, it } from "vite-plus/test";
import * as atoms from "../src/client/atoms";
import type { RoomView } from "../src/shared/protocol";
import { bettingView, opIdOf, roomStore } from "./room-store";

// つなぎ直したとき、返事を待っていたチップをどうするか。つなぎ直す前と同じ賭けの途中（同じ曲で受付中か受付終了、
// デモなら練習の最中のまま）で、局面に入っていなければ、届かなかったので手元へ戻す。それ以外は戻さない
// （曲が進んだら精算まで済んだかもしれない。中断なら払い戻し済み）

const lobbyDemo: RoomView = {
  ...bettingView,
  phase: "lobby",
  songId: null,
  deadline: null,
  demo: { phase: "practicing", coins: { t1: 1000, t2: 1000 }, bets: [] },
};

/** `before` の局面で夏に1枚置いて返事を待っているあいだに切れ、`after` の局面でつなぎ直したときに手元へ戻すチップ。 */
function returnedAfterReconnect(before: RoomView, after: RoomView) {
  const { store, sent, reconnect } = roomStore(before);
  store.set(atoms.placeBet, before.demo ? "d1" : "w1");
  const opId = opIdOf(sent[0]);
  reconnect(after);
  return { returned: store.get(atoms.returned).map((op) => op.opId), opId };
}

describe("デモの練習", () => {
  it("練習の最中のままなら、局面に入っていない練習のチップを手元へ戻す", () => {
    // Act
    const { returned, opId } = returnedAfterReconnect(lobbyDemo, lobbyDemo);

    // Assert
    expect(returned).toEqual([opId]);
  });

  it("練習の開示を受けたあとで切れ、やり直しの練習でつなぎ直したら戻さない（前の練習のチップは精算された）", () => {
    // Arrange: 練習で置いて返事を待っているうちに、練習の開示を受けた
    const { store, snapshot, reconnect } = roomStore(lobbyDemo);
    store.set(atoms.placeBet, "d1");
    snapshot({ ...lobbyDemo, version: 4, demo: { ...lobbyDemo.demo!, phase: "practiceRevealed" } });

    // Act
    reconnect({ ...lobbyDemo, version: 5 });

    // Assert
    expect(store.get(atoms.returned)).toEqual([]);
  });

  it("練習の開示まで進んでいたら戻さない", () => {
    // Arrange
    const revealed: RoomView = { ...lobbyDemo, demo: { ...lobbyDemo.demo!, phase: "practiceRevealed" } };

    // Act
    const { returned } = returnedAfterReconnect(lobbyDemo, revealed);

    // Assert
    expect(returned).toEqual([]);
  });
});

describe("本番の曲", () => {
  it("同じ曲で受付終了になっていたら、局面に入っていないチップを手元へ戻す", () => {
    // Act
    const { returned, opId } = returnedAfterReconnect(bettingView, { ...bettingView, phase: "locked", deadline: null });

    // Assert
    expect(returned).toEqual([opId]);
  });

  it("切れているあいだに中断され、別の曲の受付中になっていたら戻さない", () => {
    // Act
    const { returned } = returnedAfterReconnect(bettingView, { ...bettingView, version: 7, songId: "s2" });

    // Assert
    expect(returned).toEqual([]);
  });

  it("ほかの歌手の同じ ID の曲（流した曲の数が違う）の受付中になっていたら戻さない", () => {
    // Arrange: 曲の ID はデータセットの中でだけ重ならない。歌手を替えて、同じ ID の曲を次の曲にした
    const otherArtist: RoomView = { ...bettingView, version: 9, artistId: "b", played: 1, playedSongIds: ["s1"] };

    // Act
    const { returned } = returnedAfterReconnect(bettingView, otherArtist);

    // Assert
    expect(returned).toEqual([]);
  });

  it("切れているあいだに中断され、同じ曲の曲名表示に戻っていたら戻さない（チップは払い戻された）", () => {
    // Act
    const { returned } = returnedAfterReconnect(bettingView, {
      ...bettingView,
      version: 4,
      phase: "titleShown",
      deadline: null,
    });

    // Assert
    expect(returned).toEqual([]);
  });
});

describe("手元へ戻すチップの知らせ", () => {
  it("局面の種類が変わらない局面が届いても、まだ飛ばしていない戻すチップは捨てない", () => {
    // Arrange: 却下されたチップが手元へ戻るのを待っている
    const { store, sent, receive, snapshot } = roomStore();
    store.set(atoms.placeBet, "w1");
    const opId = opIdOf(sent[0]);
    receive({ type: "bet.rejected", opId, reason: "closed" });

    // Act: ほかの人が入った（受付中のまま）
    snapshot({ ...bettingView, members: [...bettingView.members, { id: "m3", nickname: "じろう", teamId: "t1" }] });

    // Assert
    expect(store.get(atoms.returned).map((op) => op.opId)).toEqual([opId]);
  });
});
