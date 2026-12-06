import type { Dataset } from "../src/shared/dataset";
import { DEFAULT_SETTINGS, type Chip, type Settings } from "../src/shared/rules";
import type { AdminAction, ClientMessage } from "../src/shared/protocol";
import { RoomCore, type RoomCoreDeps } from "../src/server/room-core";
import { datasets } from "./datasets";

// データセットは test/datasets.ts に置く（RoomCore を読み込まずに使えるように。test/oracles が使う）
export { artistA, artistB, datasets } from "./datasets";

/** 偽の時計と連番の ID。`clock.now` を書き換えて時間を進める。 */
export function testDeps(sets: readonly Dataset[] = datasets) {
  const clock = { now: 1_000_000 };
  let ids = 0;
  const deps: RoomCoreDeps = { datasets: sets, now: () => clock.now, newId: () => `id${++ids}` };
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
