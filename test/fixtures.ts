import type { Dataset } from "../src/shared/dataset";
import { DEFAULT_SETTINGS, type Chip, type Settings } from "../src/shared/rules";
import type { AdminAction, ClientMessage } from "../src/shared/protocol";
import { RoomCore, type RoomCoreDeps } from "../src/server/room-core";

/** 盤面を `board` で絞る曲と、ワード表全体を使う曲の両方を持つ歌手。 */
export const artistA: Dataset = {
  schemaVersion: 1,
  artist: { id: "artist-a", name: "歌手A" },
  words: [
    { id: "a-summer", text: "夏", odds: 2.2 },
    { id: "a-tears", text: "涙", odds: 4.2 },
    { id: "a-bike", text: "自転車", odds: 14 },
    { id: "a-sky", text: "空", odds: 1.5 },
  ],
  songs: [
    { id: "a1", title: "曲A1", answers: ["a-summer", "a-bike"], board: ["a-summer", "a-tears", "a-bike"] },
    { id: "a2", title: "曲A2", answers: ["a-tears"] },
    { id: "a3", title: "曲A3", answers: ["a-sky"] },
  ],
};

export const artistB: Dataset = {
  schemaVersion: 1,
  artist: { id: "artist-b", name: "歌手B" },
  words: [
    { id: "b-love", text: "愛", odds: 1.8 },
    { id: "b-star", text: "星", odds: 3.5 },
  ],
  songs: [
    { id: "b1", title: "曲B1", answers: ["b-star"] },
    { id: "b2", title: "曲B2", answers: [] },
  ],
};

export const datasets = [artistA, artistB];

/** 偽の時計と連番の ID。`clock.now` を書き換えて時間を進める。 */
export function testDeps(sets: readonly Dataset[] = datasets) {
  const clock = { now: 1_000_000 };
  let ids = 0;
  const deps: RoomCoreDeps = { datasets: sets, dataVersion: "test-1", now: () => clock.now, newId: () => `id${++ids}` };
  return { deps, clock };
}

export function createRoom(settings: Settings = DEFAULT_SETTINGS, sets: readonly Dataset[] = datasets) {
  const { deps, clock } = testDeps(sets);
  const core = RoomCore.create(deps, { code: "1234", settings });
  return { core, deps, clock };
}

export function joinAs(core: RoomCore, nickname: string, teamId: string): string {
  const joined = core.join({ nickname, teamId });
  if ("error" in joined) throw new Error(`join failed: ${joined.error}`);
  return joined.pass.memberId;
}

/** いまの版番号を付けた司会者の操作。 */
export function admin(core: RoomCore, action: AdminAction): Extract<ClientMessage, { type: "admin" }> {
  return { type: "admin", expectedVersion: core.view().version, action };
}

/** `memberId` が司会者として操作を送る。`by` で別の人からも送れる。 */
export const hostGo =
  (core: RoomCore, memberId: string) =>
  (action: AdminAction, by = memberId) =>
    core.handle(by, admin(core, action));

export const place = (opId: string, wordId: string, amount: Chip): ClientMessage => ({
  type: "bet.place",
  opId,
  wordId,
  amount,
});
export const undoChip = (opId: string, target: string): ClientMessage => ({ type: "bet.undo", opId, target });

/** 締切時刻 + 猶予まで時計を進め、アラームで締める。 */
export function lock(room: { core: RoomCore; clock: { now: number } }) {
  room.clock.now = room.core.alarmAt()!;
  return room.core.deadline();
}

/** アリス（t1、司会者）とボブ（t2）が入ったロビー。`go` は司会者の操作。 */
export function lobbyRoom(settings = DEFAULT_SETTINGS) {
  const room = createRoom(settings);
  const alice = joinAs(room.core, "アリス", "t1");
  const bob = joinAs(room.core, "ボブ", "t2");
  return { ...room, alice, bob, host: alice, go: hostGo(room.core, alice) };
}

/** さらに開始して、歌手を選んだ待機の局面。 */
export function startedRoom(settings = DEFAULT_SETTINGS, artistId = "artist-a") {
  const room = lobbyRoom(settings);
  room.go({ kind: "startGame" });
  room.go({ kind: "changeArtist", artistId });
  return room;
}

/** さらに曲名を出して BETスタートまで進める。 */
export function bettingRoom(settings = DEFAULT_SETTINGS, artistId = "artist-a", songId = "a1") {
  const room = startedRoom(settings, artistId);
  room.go({ kind: "showTitle", songId });
  room.go({ kind: "betStart" });
  return room;
}
