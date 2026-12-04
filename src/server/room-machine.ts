import { createMachine, types } from "xstate";
import { boardOf, type Dataset, type Song } from "../shared/dataset";
import { settleRound } from "../shared/payout";
import type { FinalStats, Member, RoundResult } from "../shared/protocol";
import { DEFAULT_TEAM_COUNT, GRACE_MS, MAX_TEAMS, RESCUE_COINS, type Settings } from "../shared/rules";
import {
  addPayouts,
  placeBet,
  refund,
  rejectBet,
  undoBet,
  type Ledger,
  type PlaceEvent,
  type UndoEvent,
} from "./room-ledger";

/** 開示した1曲から最終結果に要るものだけ。 */
export type RoundRecord = {
  bestHit: NonNullable<FinalStats["bestHit"]> | null;
  bestGain: { teamId: string; delta: number } | null;
};

type Score = Pick<RoomContext, "coins" | "playedSongIds" | "rounds">;

export type RoomContext = Ledger & {
  code: string;
  dataVersion: string;
  version: number;
  settings: Settings;
  teams: { id: string; name: string }[];
  members: Member[];
  artistId: string | null;
  songId: string | null;
  playedSongIds: string[];
  deadline: number | null;
  result: RoundResult | null;
  rounds: RoundRecord[];
  /** 曲名を出す前の残高。曲名表示の取り消しで、救済で配った分も戻す。 */
  beforeTitle: Record<string, number>;
  /** 開示の前の点数。開示の取り消しで戻す。 */
  beforeReveal: Score | null;
};

export type RoomInput = { code: string; settings: Settings; dataVersion: string };

const team = (index: number) => ({ id: `t${index + 1}`, name: `チーム${index + 1}` });
const coinsFor = (teams: RoomContext["teams"], amount: number) => Object.fromEntries(teams.map((t) => [t.id, amount]));

/** 同じチームに同じ名前があれば後ろに番号を付ける（たろう2）。 */
function uniqueName(members: readonly Member[], teamId: string, nickname: string): string {
  const taken = new Set(members.filter((m) => m.teamId === teamId).map((m) => m.nickname));
  let name = nickname;
  for (let n = 2; taken.has(name); n++) name = `${nickname}${n}`;
  return name;
}

function roundRecord(bets: Ledger["bets"], dataset: Dataset, song: Song, deltas: RoundResult["deltas"]): RoundRecord {
  let bestHit: RoundRecord["bestHit"] = null;
  for (const bet of bets) {
    const odds = dataset.words.find((w) => w.id === bet.wordId)?.odds ?? 0;
    if (song.answers.includes(bet.wordId) && odds > (bestHit?.odds ?? 0)) {
      bestHit = { teamId: bet.teamId, artistId: dataset.artist.id, wordId: bet.wordId, odds };
    }
  }
  let bestGain: RoundRecord["bestGain"] = null;
  for (const [teamId, delta] of Object.entries(deltas)) {
    if (delta > (bestGain?.delta ?? 0)) bestGain = { teamId, delta };
  }
  return { bestHit, bestGain };
}

/** 同じ値のときは先の曲を採る。 */
export function finalStats(rounds: readonly RoundRecord[]): FinalStats {
  const stats: FinalStats = { bestHit: null, bestRound: null };
  rounds.forEach(({ bestHit, bestGain }, index) => {
    if (bestHit && bestHit.odds > (stats.bestHit?.odds ?? 0)) stats.bestHit = bestHit;
    if (bestGain && bestGain.delta > (stats.bestRound?.delta ?? 0)) stats.bestRound = { ...bestGain, round: index + 1 };
  });
  return stats;
}

/** ルームの局面の機械。時計は `betStart` と `deadline` のイベントで受け取り、自分では読まない。 */
export function createRoomMachine(datasets: readonly Dataset[]) {
  const datasetOf = (artistId: string | null) => datasets.find((d) => d.artist.id === artistId);
  /** いまの曲。titleShown から revealed のあいだは必ずある。 */
  const current = (context: RoomContext) => {
    const dataset = datasetOf(context.artistId)!;
    return { dataset, song: dataset.songs.find((s) => s.id === context.songId)! };
  };
  /** 曲名を出せるのは、選んだ歌手のまだ流していない曲で、設定の曲数に達していないとき。 */
  const playable = (context: RoomContext, songId: string) =>
    context.playedSongIds.length < context.settings.songCount && !context.playedSongIds.includes(songId)
      ? datasetOf(context.artistId)?.songs.find((s) => s.id === songId)
      : undefined;
  const titleShown = (context: RoomContext, song: Song): Partial<RoomContext> => ({
    version: context.version + 1,
    songId: song.id,
    beforeTitle: context.coins,
    coins: Object.fromEntries(Object.entries(context.coins).map(([id, c]) => [id, c === 0 ? RESCUE_COINS : c])),
    bets: [],
    ops: {},
    result: null,
    beforeReveal: null,
  });
  const noRound = { songId: null, deadline: null, bets: [], result: null, beforeReveal: null };
  const board = (context: RoomContext) => {
    const { dataset, song } = current(context);
    return boardOf(dataset, song);
  };

  return createMachine({
    id: "room",
    schemas: {
      input: types<RoomInput>(),
      context: types<RoomContext>(),
      tags: types<"demoAllowed">(),
      events: {
        join: types<{ memberId: string; nickname: string; teamId: string }>(),
        "member.update": types<{ memberId: string; nickname?: string; teamId?: string }>(),
        "bet.place": types<PlaceEvent>(),
        "bet.undo": types<UndoEvent>(),
        deadline: types<{ now: number }>(),
        updateSettings: types<{ settings: Settings }>(),
        addTeam: types<{}>(),
        startGame: types<{}>(),
        changeArtist: types<{ artistId: string }>(),
        showTitle: types<{ songId: string }>(),
        betStart: types<{ now: number }>(),
        abort: types<{}>(),
        reveal: types<{}>(),
        undo: types<{}>(),
        nextSong: types<{ songId: string }>(),
        final: types<{}>(),
        end: types<{}>(),
        playAgain: types<{}>(),
        close: types<{}>(),
      },
    },
    context: ({ input }) => {
      const teams = Array.from({ length: DEFAULT_TEAM_COUNT }, (_, i) => team(i));
      const coins = coinsFor(teams, input.settings.initialCoins);
      return {
        ...input,
        version: 0,
        teams,
        members: [],
        artistId: null,
        playedSongIds: [],
        rounds: [],
        coins,
        ops: {},
        beforeTitle: coins,
        ...noRound,
      };
    },
    // 受付中でなければチップは置けない。受付中の局面がこれを上書きする。
    on: {
      "bet.place": ({ context, event }) => ({ context: rejectBet(context, event.opId, "closed") }),
      "bet.undo": ({ context, event }) => ({ context: rejectBet(context, event.opId, "closed") }),
    },
    initial: "lobby",
    states: {
      lobby: {
        tags: ["demoAllowed"],
        on: {
          join: ({ context, event }) => {
            if (!context.teams.some((t) => t.id === event.teamId)) return undefined;
            const nickname = uniqueName(context.members, event.teamId, event.nickname);
            return {
              context: { members: [...context.members, { id: event.memberId, nickname, teamId: event.teamId }] },
            };
          },
          "member.update": ({ context, event }) => {
            const self = context.members.find((m) => m.id === event.memberId);
            if (!self) return undefined;
            const teamId = event.teamId ?? self.teamId;
            if (!context.teams.some((t) => t.id === teamId)) return undefined;
            const others = context.members.filter((m) => m !== self);
            const member = { ...self, teamId, nickname: uniqueName(others, teamId, event.nickname ?? self.nickname) };
            return { context: { members: context.members.map((m) => (m === self ? member : m)) } };
          },
          updateSettings: ({ event }) => ({ context: { settings: event.settings } }),
          addTeam: ({ context }) => {
            if (context.teams.length >= MAX_TEAMS) return undefined;
            const added = team(context.teams.length);
            const teams = [...context.teams, added];
            return { context: { teams, coins: { ...context.coins, [added.id]: context.settings.initialCoins } } };
          },
          startGame: ({ context }) => {
            if (context.members.length === 0) return undefined;
            return {
              target: "waiting",
              context: { version: context.version + 1, coins: coinsFor(context.teams, context.settings.initialCoins) },
            };
          },
        },
      },
      waiting: {
        tags: ["demoAllowed"],
        on: {
          changeArtist: ({ context, event }) => {
            if (!datasetOf(event.artistId)) return undefined;
            return { target: "waiting", context: { version: context.version + 1, artistId: event.artistId } };
          },
          showTitle: ({ context, event }) => {
            const song = playable(context, event.songId);
            if (!song) return undefined;
            return { target: "titleShown", context: titleShown(context, song) };
          },
          end: ({ context }) => ({ target: "finished", context: { version: context.version + 1 } }),
        },
      },
      titleShown: {
        on: {
          betStart: ({ context, event }) => ({
            target: "betting",
            context: { version: context.version + 1, deadline: event.now + context.settings.betSeconds * 1000 },
          }),
          undo: ({ context }) => ({
            target: "waiting",
            context: { version: context.version + 1, coins: context.beforeTitle, songId: null },
          }),
        },
      },
      betting: {
        on: {
          "bet.place": ({ context, event }) => ({ context: placeBet(context, event, board(context), false) }),
          "bet.undo": ({ context, event }) => ({ context: undoBet(context, event, false) }),
          // 締切時刻 + 猶予に達したら締める。DO のアラームと、各操作の前の確かめの両方から届く。
          deadline: ({ context, event }) => {
            if (event.now < context.deadline! + GRACE_MS) return undefined;
            return { target: "locked", context: { deadline: null } };
          },
          abort: ({ context }) => ({
            target: "titleShown",
            context: { version: context.version + 1, coins: refund(context), bets: [], deadline: null },
          }),
        },
      },
      locked: {
        on: {
          reveal: ({ context }) => {
            const { dataset, song } = current(context);
            const { answers, deltas, payouts } = settleRound(context.bets, dataset, song);
            return {
              target: "revealed",
              context: {
                version: context.version + 1,
                beforeReveal: { coins: context.coins, playedSongIds: context.playedSongIds, rounds: context.rounds },
                coins: addPayouts(context.coins, payouts),
                playedSongIds: [...context.playedSongIds, song.id],
                rounds: [...context.rounds, roundRecord(context.bets, dataset, song, deltas)],
                result: { answers: [...answers], deltas },
              },
            };
          },
          abort: ({ context }) => ({
            target: "titleShown",
            context: { version: context.version + 1, coins: refund(context), bets: [] },
          }),
        },
      },
      revealed: {
        tags: ["demoAllowed"],
        on: {
          undo: ({ context }) => ({
            target: "locked",
            context: { version: context.version + 1, ...context.beforeReveal!, result: null, beforeReveal: null },
          }),
          nextSong: ({ context, event }) => {
            const song = playable(context, event.songId);
            if (!song) return undefined;
            return { target: "titleShown", context: titleShown(context, song) };
          },
          changeArtist: ({ context, event }) => {
            if (!datasetOf(event.artistId)) return undefined;
            return {
              target: "waiting",
              context: { version: context.version + 1, artistId: event.artistId, ...noRound },
            };
          },
          final: ({ context }) => {
            if (context.playedSongIds.length < context.settings.songCount) return undefined;
            return { target: "finished", context: { version: context.version + 1, ...noRound } };
          },
          end: ({ context }) => ({ target: "finished", context: { version: context.version + 1, ...noRound } }),
        },
      },
      finished: {
        on: {
          undo: ({ context }) => ({ target: "waiting", context: { version: context.version + 1 } }),
          // 同じメンバー、チーム、設定のまま新しいゲームにする。コインは開始のときに配り直す
          playAgain: ({ context }) => ({
            target: "lobby",
            context: { version: context.version + 1, playedSongIds: [], rounds: [] },
          }),
          close: ({ context }) => ({ target: "closed", context: { version: context.version + 1 } }),
        },
      },
      closed: {},
    },
  });
}

export type RoomMachine = ReturnType<typeof createRoomMachine>;
