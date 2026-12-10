import * as v from "valibot";
import { setup, types } from "xstate";
import { boardOf, datasetOf, songOf } from "../../../shared/dataset";
import type { Dataset, Song, Word } from "../../../shared/dataset";
import { settleRound } from "../../../shared/payout";
import {
  canRemoveLastTeam,
  CHIPS,
  DEFAULT_TEAM_COUNT,
  GRACE_MS,
  hasPlayers,
  MAX_MEMBERS,
  MAX_TEAMS,
  RESCUE_COINS,
  RoomCodeSchema,
  SettingsSchema,
  songsLeft,
  SYNC_STEPS,
} from "../../../shared/rules";
import {
  addPayouts,
  coinsFor,
  noBets,
  placeBet,
  PlaceEventSchema,
  refund,
  undoBet,
  UndoEventSchema,
} from "../domain/ledger";
import {
  adjustOffset,
  beginSinging,
  clockTo,
  endSinging,
  glowWord,
  resetOffset,
  withdrawUnsung,
} from "../domain/karaoke";
import type { Sync } from "../domain/karaoke";
import { RoomContextSchema, roundRecord, team, uniqueName } from "../domain/room";
import type { BeforeReveal, RoomContext } from "../domain/room";
import { betRejections, ledgerOr } from "./events";

/** 曲名を出してから開示までの局面で決まっている値（typestate）。 */
type InRound = { songId: string };

// 待機からの曲名表示と、開示のあとの次の曲で同じ動き。残高が尽きたチームにはここで配る
const freshSong = { ...noBets, sync: null };

const titled = (context: RoomContext, songId: string) => ({
  songId,
  beforeTitle: context.coins,
  coins: Object.fromEntries(
    Object.entries(context.coins).map(([id, coins]) => [id, coins < CHIPS[0] ? RESCUE_COINS : coins]),
  ),
  ...freshSong,
  beforeReveal: null,
});
// 受付中と受付終了のあとで同じ動き。賭けを全部持ち主に戻す
const aborted = (context: RoomContext) => ({ coins: refund(context), ...freshSong, deadline: null });

/** 選んだ歌手のその曲を、まだ開示していない。 */
const unplayed = (context: RoomContext, songId: string) =>
  !context.rounds.some((r) => r.artistId === context.artistId && r.songId === songId);
/** そのチームがルームにない。null（どのチームにも入らない）はいつでも選べる。 */
const unknownTeam = (context: RoomContext, teamId: string | null) =>
  teamId !== null && !context.teams.some((t) => t.id === teamId);

/** 参加を断る理由。人数の上限（`full`）と、ないチーム（`invalid`）。 */
const joinRejections = { ...betRejections, full: types<undefined>() };

const events = {
  join: types<{ memberId: string; nickname: string; teamId: string | null }>(),
  "member.update": types<{ memberId: string; nickname?: string; teamId?: string | null }>(),
  "bet.place": PlaceEventSchema,
  "bet.undo": UndoEventSchema,
  deadline: types<{ now: number }>(),
  clock: types<{ now: number }>(),
  updateSettings: v.object({ settings: v.partial(SettingsSchema) }),
  addTeam: types<{}>(),
  removeTeam: types<{}>(),
  startGame: types<{}>(),
  changeArtist: types<{ artistId: string }>(),
  showTitle: types<{ songId: string }>(),
  betStart: types<{ now: number }>(),
  abort: types<{}>(),
  reveal: types<{ now: number }>(),
  undo: types<{}>(),
  nextSong: types<{ songId: string }>(),
  final: types<{}>(),
  end: types<{}>(),
  playAgain: types<{}>(),
  close: types<{}>(),
  syncStart: types<{ now: number }>(),
  syncAdjust: v.object({ deltaMs: v.picklist(SYNC_STEPS), now: v.number() }),
  syncReset: types<{ now: number }>(),
  manualGlow: types<{ wordId: string; now: number }>(),
  syncEnd: types<{}>(),
};

/** null は受け付けない。 */
const resynced = (sync: Sync | null) => (sync === null ? undefined : { context: { sync } });

/** ルームの局面の機械。時計は `betStart` と `deadline` のイベントで受け取る。 */
export function createRoomMachine(datasets: readonly Dataset[]) {
  /** いまの曲。曲名を出してから開示まではある。 */
  const current = (context: RoomContext & InRound) => {
    const dataset = datasetOf(datasets, context.artistId)!;
    return { dataset, song: songOf(dataset, context.songId)! };
  };
  /** 曲ごとの盤面。賭けのたびに作り直さないよう、曲ごとに1回だけ作る。 */
  const boards = new WeakMap<Song, readonly Word[]>();
  const boardFor = (context: RoomContext & InRound) => {
    const { dataset, song } = current(context);
    const made = boards.get(song);
    if (made) return made;
    const board = boardOf(dataset, song);
    boards.set(song, board);
    return board;
  };
  /** 曲名を出せるのは、選んだ歌手のまだ流していない曲で、設定の曲数に達していないとき。 */
  const playable = (context: RoomContext, songId: string) =>
    songsLeft(context.rounds.length, context.settings) &&
    unplayed(context, songId) &&
    songOf(datasetOf(datasets, context.artistId), songId) !== undefined;
  /** 曲名を出す（待機からと、開示のあとの次の曲で同じ）。出せない曲なら受け付けない。 */
  const toTitle = (context: RoomContext, songId: string) =>
    playable(context, songId) ? { target: "titleShown" as const, context: titled(context, songId) } : undefined;
  /** 歌手を選べるのは、データセットのある歌手。 */
  const knownArtist = (artistId: string) => datasetOf(datasets, artistId) !== undefined;
  /** 曲を離れる。待機中は、もとからこの値が入っている。 */
  const noRound = { songId: null, deadline: null, ...freshSong, beforeReveal: null };
  const timelineOf = (context: RoomContext & InRound) => current(context).song.timeline;

  return setup({
    schemas: {
      input: v.object({ code: RoomCodeSchema, settings: SettingsSchema }),
      context: RoomContextSchema,
      tags: types<"demoAllowed">(),
      events,
      rejections: joinRejections,
    },
    // 締切時刻は受付中だけ、開示の前の点数は結果発表のあいだだけある。
    // 絞らない局面も並べておく（beta.8 では、並べていない局面があると局面の型が付かなくなる）
    states: {
      lobby: {},
      waiting: {},
      titleShown: { schemas: { context: types<InRound>() } },
      betting: { schemas: { context: types<InRound & { deadline: number }>() } },
      locked: { schemas: { context: types<InRound>() } },
      revealed: { schemas: { context: types<InRound & { beforeReveal: BeforeReveal }>() } },
      finished: {},
      closed: {},
    },
  }).createMachine({
    id: "room",
    // 違う版の保存は戻さない（ルームは長く残らないので移し替えない）。
    // 2: 開示した曲の記録の最高配当を、同点のチームをみな持つ一覧（bestHits）にし、台帳に取り消しの記録（undone）を足した
    // 3: 同期（sync）を足した
    version: "3",
    // コインは開始のときに配る
    context: ({ input }) => ({
      ...input,
      teams: Array.from({ length: DEFAULT_TEAM_COUNT }, (_, i) => team(i)),
      members: [],
      artistId: null,
      rounds: [],
      coins: {},
      beforeTitle: {},
      ...noRound,
    }),
    initial: "lobby",
    states: {
      lobby: {
        tags: ["demoAllowed"],
        on: {
          // ロビーでなければ参加は受け付けない（どの局面にも join はない）
          join: ({ context, event, reject }) => {
            if (context.members.length >= MAX_MEMBERS) return reject([{ type: "full" }]);
            if (unknownTeam(context, event.teamId)) return reject([{ type: "invalid" }]);
            const nickname = uniqueName(context.members, event.teamId, event.nickname);
            return {
              context: { members: [...context.members, { id: event.memberId, nickname, teamId: event.teamId }] },
            };
          },
          "member.update": ({ context, event }) => {
            const self = context.members.find((member) => member.id === event.memberId);
            if (self === undefined) return;
            // teamId がない（undefined）ときはそのまま。null はどのチームにも入らない
            const teamId = event.teamId === undefined ? self.teamId : event.teamId;
            if (unknownTeam(context, teamId)) return;
            const others = context.members.filter((member) => member !== self);
            const member = { ...self, teamId, nickname: uniqueName(others, teamId, event.nickname ?? self.nickname) };
            return { context: { members: context.members.map((other) => (other === self ? member : other)) } };
          },
          // 変えた項目だけが届く。2人が別の項目を同時に変えても両方残る
          updateSettings: {
            context: ({ context, event }) => ({ settings: { ...context.settings, ...event.settings } }),
          },
          addTeam: ({ context }) => {
            if (context.teams.length >= MAX_TEAMS) return;
            return { context: { teams: [...context.teams, team(context.teams.length)] } };
          },
          // 減らすのは最後のチームだけで、誰も入っていないときだけ（入っている人のチームを勝手に変えない）
          removeTeam: ({ context }) => {
            if (!canRemoveLastTeam(context)) return;
            return { context: { teams: context.teams.slice(0, -1) } };
          },
          // チームに入っている人が1人もいなければ始めない（司会だけの人では遊べない）
          startGame: ({ context }) => {
            if (!hasPlayers(context.members)) return;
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
          changeArtist: ({ event }) => {
            if (knownArtist(event.artistId)) return { target: "waiting", context: { artistId: event.artistId } };
          },
          showTitle: ({ context, event }) => toTitle(context, event.songId),
          end: { target: "finished" },
        },
      },
      titleShown: {
        on: {
          betStart: {
            target: "betting",
            context: ({ context, event }) => ({ deadline: event.now + context.settings.betSeconds * 1000 }),
          },
          undo: { target: "waiting", context: ({ context }) => ({ coins: context.beforeTitle, songId: null }) },
        },
      },
      betting: {
        on: {
          "bet.place": ({ context, event, reject }) => ledgerOr(placeBet(context, event, boardFor(context)), reject),
          "bet.undo": ({ context, event, reject }) => ledgerOr(undoBet(context, event), reject),
          // 締切時刻 + 猶予に達したら締める。まだなら受け付けない。
          // DO のアラームと、各操作の前の確かめ（usecase の tick）の両方から、そのときの時計の値を持って届く。
          deadline: ({ context, event }) => {
            if (event.now < context.deadline + GRACE_MS) return;
            return { target: "locked", context: { deadline: null } };
          },
          abort: { target: "titleShown", context: ({ context }) => aborted(context) },
        },
      },
      locked: {
        on: {
          syncStart: ({ context, event }) => resynced(beginSinging(context.sync, timelineOf(context), event.now)),
          syncAdjust: ({ context, event }) =>
            resynced(adjustOffset(context.sync, timelineOf(context), event.deltaMs, event.now)),
          syncReset: ({ context, event }) => resynced(resetOffset(context.sync, timelineOf(context), event.now)),
          manualGlow: ({ context, event }) => {
            const onBoard = boardFor(context).some((word) => word.id === event.wordId);
            return resynced(onBoard ? glowWord(context.sync, event.wordId, event.now) : null);
          },
          syncEnd: ({ context }) => resynced(endSinging(context.sync)),
          clock: ({ context, event }) => resynced(clockTo(context.sync, timelineOf(context), event.now)),
          // 同期は残す（開示のあとは時刻を進めず、取り消せば続きから光る）
          reveal: {
            target: "revealed",
            context: ({ context, event }) => {
              const { dataset, song } = current(context);
              const { deltas, payouts } = settleRound(context.bets, dataset, song);
              return {
                sync: withdrawUnsung(context.sync, event.now),
                beforeReveal: { coins: context.coins, rounds: context.rounds },
                coins: addPayouts(context.coins, payouts),
                rounds: [...context.rounds, roundRecord(context, dataset, song, deltas)],
              };
            },
          },
          abort: { target: "titleShown", context: ({ context }) => aborted(context) },
        },
      },
      revealed: {
        tags: ["demoAllowed"],
        on: {
          undo: { target: "locked", context: ({ context }) => ({ ...context.beforeReveal, beforeReveal: null }) },
          nextSong: ({ context, event }) => toTitle(context, event.songId),
          changeArtist: ({ event }) => {
            if (knownArtist(event.artistId)) {
              return { target: "waiting", context: { artistId: event.artistId, ...noRound } };
            }
          },
          final: ({ context }) => {
            if (songsLeft(context.rounds.length, context.settings)) return;
            return { target: "finished", context: noRound };
          },
          end: { target: "finished", context: noRound },
        },
      },
      finished: {
        on: {
          undo: { target: "waiting" },
          // 同じメンバー、チーム、設定のまま新しいゲームにする。コインは開始のときに配り直す
          // （beta.8 では、`rounds: []` をそのまま書くと局面の型が付かなくなるので、関数で返す）
          playAgain: { target: "lobby", context: () => ({ rounds: [] }) },
          close: { target: "closed" },
        },
      },
      closed: {},
    },
  });
}

export type RoomMachine = ReturnType<typeof createRoomMachine>;
