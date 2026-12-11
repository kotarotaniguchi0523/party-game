/**
 * 状態から、端末に見せるもの（局面、のぞいたときの要約、データセット）とアラームの時刻を作る。純粋な関数。
 */
import { datasetOf, songOf, withoutAnswers } from "../../../shared/dataset";
import type { Dataset } from "../../../shared/dataset";
import { serverTime } from "../../../shared/protocol";
import type { Phase, RoomPeek, RoomView, ServerMessage, SyncView } from "../../../shared/protocol";
import { GRACE_MS } from "../../../shared/rules";
import { nextAlarm } from "../domain/karaoke";
import type { Sync } from "../domain/karaoke";
import { finalStats } from "../domain/room";
import type { RoomState } from "./commands";

export const phaseOf = (state: RoomState): Phase => state.room.value;

const songIn = (state: RoomState, datasets: readonly Dataset[]) =>
  songOf(datasetOf(datasets, state.room.context.artistId), state.room.context.songId);

/** まだ知らせていない出現の位置は見せない（例外60）。開示のあとは終えたと見せる。 */
const syncView = (sync: Sync, durationMs: number | null, phase: Phase): SyncView => ({
  startedAt: serverTime(sync.startedAt),
  offsetMs: sync.offsetMs,
  durationMs,
  ended: sync.ended || phase === "revealed",
  glows: sync.glows.map((glow) => ({ ...glow, at: serverTime(glow.at) })),
});

/** 全員に見せる局面。 */
export function viewOf(state: RoomState, datasets: readonly Dataset[]): RoomView {
  const { room, demo, version } = state;
  const { context } = room;
  const phase = phaseOf(state);
  const song = songIn(state, datasets);
  return {
    code: context.code,
    version,
    phase,
    settings: context.settings,
    teams: context.teams.map((t) => ({ ...t, coins: context.coins[t.id] ?? 0 })),
    members: context.members,
    artistId: context.artistId,
    songId: context.songId,
    played: context.rounds.length,
    playedSongIds: context.rounds.filter((r) => r.artistId === context.artistId).map((r) => r.songId),
    deadline: context.deadline === null ? null : serverTime(context.deadline),
    bets: context.bets,
    answers: room.matches("revealed") ? song!.answers : null,
    final: phase === "finished" || phase === "closed" ? finalStats(context.rounds) : null,
    demo: demo && { phase: demo.value, coins: demo.context.coins, bets: demo.context.bets },
    hostId: state.host,
    sync: context.sync && syncView(context.sync, song!.timeline?.durationMs ?? null, phase),
  };
}

/** 参加する前にのぞく、局面とチームごとの人数。 */
export function peekOf(state: RoomState): RoomPeek {
  const { teams, members } = state.room.context;
  return {
    phase: phaseOf(state),
    teams: teams.map((t) => ({ ...t, memberCount: members.filter((member) => member.teamId === t.id).length })),
  };
}

/** 全員へ配る局面。`now` はサーバーの時計（端末が締切までの残りを出すのに使う）。 */
export const snapshotOf = (
  state: RoomState,
  { datasets, now }: { datasets: readonly Dataset[]; now: number },
): ServerMessage => ({ type: "room.snapshot", serverNow: serverTime(now), view: viewOf(state, datasets) });

const same = (left: unknown, right: unknown): boolean => {
  if (left === right) return true;
  if (typeof left !== "object" || typeof right !== "object" || left === null || right === null) return false;
  if (Array.isArray(left) !== Array.isArray(right)) return false;
  const one = left as Record<string, unknown>;
  const other = right as Record<string, unknown>;
  const keys = Object.keys(one);
  return keys.length === Object.keys(other).length && keys.every((key) => same(one[key], other[key]));
};

type Patch = { view: Partial<RoomView>; glows?: SyncView["glows"] };

function addedGlows(before: SyncView | null, after: SyncView | null): SyncView["glows"] | null {
  if (before === null || after === null || after.glows.length < before.glows.length) return null;
  const kept = before.glows.every((glow, i) => same(glow, after.glows[i]));
  const rest = same({ ...before, glows: [] }, { ...after, glows: [] });
  return kept && rest ? after.glows.slice(before.glows.length) : null;
}

/** 変わった項目。なければ null */
export function patchOf(before: RoomView, after: RoomView): Patch | null {
  const keys = (Object.keys(after) as (keyof RoomView)[]).filter((key) => !same(before[key], after[key]));
  const glows = keys.includes("sync") ? addedGlows(before.sync, after.sync) : null;
  const changed = glows === null ? keys : keys.filter((key) => key !== "sync");
  if (changed.length === 0 && (glows === null || glows.length === 0)) return null;
  const view = Object.fromEntries(changed.map((key) => [key, after[key]])) as Partial<RoomView>;
  return glows === null || glows.length === 0 ? { view } : { view, glows };
}

/** 端末に渡すデータセット。答えは開示のときに局面（`answers`）で渡す。 */
export const dataOf = (datasets: readonly Dataset[]): ServerMessage => ({
  type: "room.data",
  datasets: datasets.map((dataset) => withoutAnswers(dataset)),
});

/** アラームの時刻。受付中は締切時刻 + 猶予、歌唱中は次の出現か曲の終わり。ほかは null。 */
export function alarmAtOf(state: RoomState, datasets: readonly Dataset[]): number | null {
  const { room } = state;
  if (room.matches("betting")) return room.context.deadline + GRACE_MS;
  const { sync } = room.context;
  return room.matches("locked") && sync !== null ? nextAlarm(sync, songIn(state, datasets)!.timeline) : null;
}
