import { createMachine, types } from "xstate";
import { boardOf, datasetOf, songOf, type Dataset, type Song, type Word } from "../shared/dataset";
import { settleRound } from "../shared/payout";
import type { FinalStats, Member, RoundResult } from "../shared/protocol";
import {
  CHIPS,
  DEFAULT_TEAM_COUNT,
  GRACE_MS,
  MAX_TEAMS,
  NICKNAME_MAX,
  RESCUE_COINS,
  songsLeft,
  type Settings,
} from "../shared/rules";
import {
  addPayouts,
  coinsFor,
  placeBet,
  refund,
  undoBet,
  type Ledger,
  type PlaceEvent,
  type UndoEvent,
} from "./room-ledger";

/** 開示した1曲から、流した曲の印と最終結果に要るものだけ。 */
type RoundRecord = {
  artistId: string;
  songId: string;
  bestHit: FinalStats["bestHit"];
  bestGain: { teamId: string; delta: number } | null;
};

export type RoomContext = Ledger & {
  code: string;
  settings: Settings;
  teams: { id: string; name: string }[];
  members: Member[];
  artistId: string | null;
  songId: string | null;
  deadline: number | null;
  /** 開示した曲。流した曲と最終結果はここから出す。 */
  rounds: RoundRecord[];
  /** 曲名を出す前の残高。曲名表示の取り消しで、救済で配った分も戻す。 */
  beforeTitle: Record<string, number>;
  /** 開示の前の点数。開示の取り消しで戻す。 */
  beforeReveal: Pick<RoomContext, "coins" | "rounds"> | null;
};

type RoomInput = { code: string; settings: Settings };

const team = (index: number) => ({ id: `t${index + 1}`, name: `チーム${index + 1}` });

/** 同じチームに同じ名前があれば後ろに番号を付ける（たろう2）。 */
function uniqueName(members: readonly Member[], teamId: string, nickname: string): string {
  const taken = new Set(members.filter((m) => m.teamId === teamId).map((m) => m.nickname));
  let name = nickname;
  for (let n = 2; taken.has(name); n++) {
    // 番号を付けても文字数の上限（UTF-16 の単位で数える）に収まるよう、元の名前の後ろを削る。
    // 絵文字を途中で割らないよう、1文字（コードポイント）ずつ削る
    const chars = Array.from(nickname);
    while (chars.join("").length + String(n).length > NICKNAME_MAX) chars.pop();
    name = `${chars.join("")}${n}`;
  }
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
  return { artistId: dataset.artist.id, songId: song.id, bestHit, bestGain };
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
  /** いまの曲。titleShown から revealed のあいだは必ずある。 */
  const current = (context: RoomContext) => {
    const dataset = datasetOf(datasets, context.artistId)!;
    return { dataset, song: songOf(dataset, context.songId)! };
  };
  /** 曲ごとの盤面。賭けのたびに作り直さないよう、曲ごとに1回だけ作る。 */
  const boards = new WeakMap<Song, readonly Word[]>();
  const boardFor = (dataset: Dataset, song: Song) => {
    let board = boards.get(song);
    if (!board) boards.set(song, (board = boardOf(dataset, song)));
    return board;
  };
  /** 曲名を出せるのは、選んだ歌手のまだ流していない曲で、設定の曲数に達していないとき。 */
  const playable = (context: RoomContext, songId: string) =>
    songsLeft(context.rounds.length, context.settings) &&
    !context.rounds.some((r) => r.artistId === context.artistId && r.songId === songId)
      ? songOf(datasetOf(datasets, context.artistId), songId)
      : undefined;
  // 待機からの曲名表示と、開示のあとの次の曲で同じ動き。残高が尽きたチームにはここで配る
  const toTitle = ({ context, event }: { context: RoomContext; event: { songId: string } }) => {
    const song = playable(context, event.songId);
    if (!song) return undefined;
    const rescued = Object.entries(context.coins).map(([id, c]) => [id, c < CHIPS[0] ? RESCUE_COINS : c]);
    return {
      target: "titleShown" as const,
      context: {
        songId: song.id,
        beforeTitle: context.coins,
        coins: Object.fromEntries(rescued),
        bets: [],
        beforeReveal: null,
      },
    };
  };
  // 受付中と受付終了のあとで同じ動き。賭けを全部持ち主に戻して曲名表示に戻る
  const abort = ({ context }: { context: RoomContext }) => ({
    target: "titleShown" as const,
    context: { coins: refund(context), bets: [], deadline: null },
  });
  const noRound = { songId: null, deadline: null, bets: [], beforeReveal: null };
  // 待機と開示のあとで同じ動き。待機中は noRound がもとから入っている
  const changeArtist = ({ event }: { event: { artistId: string } }) =>
    datasetOf(datasets, event.artistId)
      ? { target: "waiting" as const, context: { artistId: event.artistId, ...noRound } }
      : undefined;
  const finish = () => ({ target: "finished" as const, context: noRound });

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
        updateSettings: types<{ settings: Partial<Settings> }>(),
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
    // コインは開始のときに配る
    context: ({ input }) => ({
      ...input,
      teams: Array.from({ length: DEFAULT_TEAM_COUNT }, (_, i) => team(i)),
      members: [],
      artistId: null,
      rounds: [],
      coins: {},
      last: null,
      beforeTitle: {},
      ...noRound,
    }),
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
          // 変えた項目だけが届く。2人が別の項目を同時に変えても両方残る
          updateSettings: ({ context, event }) => ({
            context: { settings: { ...context.settings, ...event.settings } },
          }),
          addTeam: ({ context }) =>
            context.teams.length < MAX_TEAMS
              ? { context: { teams: [...context.teams, team(context.teams.length)] } }
              : undefined,
          startGame: ({ context }) => {
            if (context.members.length === 0) return undefined;
            return {
              target: "waiting",
              context: {
                coins: coinsFor(
                  context.teams.map((t) => t.id),
                  context.settings.initialCoins,
                ),
              },
            };
          },
        },
      },
      waiting: {
        tags: ["demoAllowed"],
        on: {
          changeArtist,
          showTitle: toTitle,
          end: finish,
        },
      },
      titleShown: {
        on: {
          betStart: ({ context, event }) => ({
            target: "betting",
            context: { deadline: event.now + context.settings.betSeconds * 1000 },
          }),
          undo: ({ context }) => ({ target: "waiting", context: { coins: context.beforeTitle, songId: null } }),
        },
      },
      betting: {
        on: {
          "bet.place": ({ context, event }) => {
            const { dataset, song } = current(context);
            return { context: placeBet(context, event, boardFor(dataset, song)) };
          },
          "bet.undo": ({ context, event }) => ({ context: undoBet(context, event) }),
          // 締切時刻 + 猶予に達したら締める。DO のアラームと、各操作の前の確かめの両方から届く。
          deadline: ({ context, event }) => {
            if (event.now < context.deadline! + GRACE_MS) return undefined;
            return { target: "locked", context: { deadline: null } };
          },
          abort,
        },
      },
      locked: {
        on: {
          reveal: ({ context }) => {
            const { dataset, song } = current(context);
            const { deltas, payouts } = settleRound(context.bets, dataset, song);
            return {
              target: "revealed",
              context: {
                beforeReveal: { coins: context.coins, rounds: context.rounds },
                coins: addPayouts(context.coins, payouts),
                rounds: [...context.rounds, roundRecord(context.bets, dataset, song, deltas)],
              },
            };
          },
          abort,
        },
      },
      revealed: {
        tags: ["demoAllowed"],
        on: {
          undo: ({ context }) => ({ target: "locked", context: { ...context.beforeReveal!, beforeReveal: null } }),
          nextSong: toTitle,
          changeArtist,
          final: ({ context }) => (songsLeft(context.rounds.length, context.settings) ? undefined : finish()),
          end: finish,
        },
      },
      finished: {
        on: {
          undo: { target: "waiting" },
          // 同じメンバー、チーム、設定のまま新しいゲームにする。コインは開始のときに配り直す
          playAgain: { target: "lobby", context: { rounds: [] } },
          close: { target: "closed" },
        },
      },
      closed: {},
    },
  });
}

export type RoomMachine = ReturnType<typeof createRoomMachine>;
