/**
 * 状態から、端末に見せるもの（局面、のぞいたときの要約、データセット）と、入れておくアラームの時刻を作る。どれも純粋な関数。
 */
import { datasetOf, songOf, withoutAnswers } from "../../../shared/dataset";
import type { Dataset } from "../../../shared/dataset";
import { serverTime } from "../../../shared/protocol";
import type { Phase, RoomPeek, RoomView, ServerMessage } from "../../../shared/protocol";
import { GRACE_MS } from "../../../shared/rules";
import { finalStats } from "../domain/room";
import type { RoomState } from "./commands";

export const phaseOf = (state: RoomState): Phase => state.room.value;

/** 全員に見せる局面。 */
export function viewOf(state: RoomState, datasets: readonly Dataset[]): RoomView {
  const { room, demo, version } = state;
  const { context } = room;
  const phase = phaseOf(state);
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
    answers: room.matches("revealed") ? songOf(datasetOf(datasets, context.artistId), context.songId)!.answers : null,
    final: phase === "finished" || phase === "closed" ? finalStats(context.rounds) : null,
    demo: demo && { phase: demo.value, coins: demo.context.coins, bets: demo.context.bets },
    hostId: state.host,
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

/** 端末に渡すデータセット。答えは開示のときに局面（`answers`）で渡す。 */
export const dataOf = (datasets: readonly Dataset[]): ServerMessage => ({
  type: "room.data",
  datasets: datasets.map((dataset) => withoutAnswers(dataset)),
});

/** 締め切りのアラームの時刻（締切時刻 + 猶予）。受付中でなければ null。 */
export const alarmAtOf = (state: RoomState): number | null =>
  state.room.matches("betting") ? state.room.context.deadline + GRACE_MS : null;
