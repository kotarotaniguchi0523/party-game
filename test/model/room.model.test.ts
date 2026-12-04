/**
 * ルームの進行のモデルのテスト（参加者の目）。
 * モデルは要件定義書の「ルーム（ゲーム全体）の状態」の表と例外の表から書いた。実装は見ていない。
 * 契約（.spec/contract.md）から取ったところには「（契約）」と書いた。
 */
import { assertTestCoverage, testPaths, type TestSut } from "@xstate/test/paths";
import { describe, expect, it } from "vitest";
import { createMachine, types, type SnapshotFrom, type StateValue } from "xstate";
import { RoomCore } from "../../src/server/room-core";
import type { Dataset } from "../../src/shared/dataset";
import type { AdminAction } from "../../src/shared/protocol";
import { GRACE_MS, MAX_TEAMS } from "../../src/shared/rules";
import { testDeps } from "../fixtures";

/** 設定の曲数。SUT も同じ設定で作る。 */
const SONG_COUNT = 5;

type Requirements = { requirements?: string | string[] };
type Context = {
  members: number;
  teams: number;
  /** 歌手を選んだか。曲名を出す前に要る。 */
  artist: boolean;
  /** 開示まで済んだ曲の数。 */
  played: number;
  /** いまの曲に置かれたチップの枚数。 */
  bets: number;
  /** デモの盤面に置かれたチップの枚数。 */
  demoBets: number;
};
const none = types<{}>();

/** デモは本番と別の層。入る前の局面の下に置き、終えたらその局面の main に戻る。 */
const demo = {
  meta: { requirements: ["F19", "例外43"] },
  initial: "practicing",
  on: {
    DEMO_END: { target: "main", context: { demoBets: 0 }, meta: { requirements: ["F19", "例外43", "例外45"] } },
  },
  states: {
    practicing: {
      on: {
        DEMO_BET: ({ context }: { context: Context }) =>
          context.members > 0 ? { context: { demoBets: context.demoBets + 1 } } : undefined,
        DEMO_REVEAL: { target: "practiceRevealed" },
      },
    },
    practiceRevealed: {
      // 練習用のコインを配り直す
      on: { DEMO_RETRY: { target: "practicing", context: { demoBets: 0 } } },
    },
  },
};

const endRound = { bets: 0 };

export const roomModel = createMachine({
  id: "room",
  schemas: {
    context: types<Context>(),
    meta: types<Requirements>(),
    events: {
      JOIN: none,
      UPDATE_SETTINGS: none,
      ADD_TEAM: none,
      START: none,
      DEMO_START: none,
      DEMO_BET: none,
      DEMO_REVEAL: none,
      DEMO_RETRY: none,
      DEMO_END: none,
      CHANGE_ARTIST: none,
      SHOW_TITLE: none,
      BET_START: none,
      BET: none,
      /** 締切時刻のあと、猶予の3秒のうちに届いたチップ。 */
      GRACE_BET: none,
      /** 締切時刻から3秒を過ぎて届いたチップ（アラームより先に届いた）。 */
      LATE_BET: none,
      UNDO_CHIP: none,
      /** 締切時刻 + 猶予にサーバーが締める（アラーム）。 */
      DEADLINE: none,
      ABORT: none,
      REVEAL: none,
      UNDO: none,
      NEXT_SONG: none,
      FINAL: none,
      END: none,
      PLAY_AGAIN: none,
      CLOSE: none,
      /** 古い版番号の司会者の操作。 */
      STALE: none,
    },
  },
  context: { members: 0, teams: 3, artist: false, played: 0, bets: 0, demoBets: 0 },
  // ほかの司会者が先に進めていたら何も変えない（例外18、19）
  on: { STALE: { context: {}, meta: { requirements: ["例外18", "例外19"] } } },
  initial: "lobby",
  states: {
    lobby: {
      meta: { requirements: ["F4", "F20", "例外48"] },
      initial: "main",
      on: {
        // ロビーとゲーム開始前のデモのあいだだけ入れる
        JOIN: { context: ({ context }) => ({ members: context.members + 1 }), meta: { requirements: ["F4"] } },
        START: ({ context }) =>
          context.members > 0 ? { target: "waiting", context: { artist: false, demoBets: 0 } } : undefined,
      },
      states: {
        main: {
          on: {
            UPDATE_SETTINGS: { context: {}, meta: { requirements: ["F20"] } },
            ADD_TEAM: ({ context }) =>
              context.teams < MAX_TEAMS ? { context: { teams: context.teams + 1 } } : undefined,
            DEMO_START: { target: "demo", meta: { requirements: ["F19"] } },
          },
        },
        demo,
      },
    },
    waiting: {
      meta: { requirements: ["F7", "F15", "F16", "例外23"] },
      initial: "main",
      states: {
        main: {
          on: {
            CHANGE_ARTIST: { target: "main", context: { artist: true }, meta: { requirements: ["F15", "例外23"] } },
            SHOW_TITLE: ({ context }) =>
              context.artist && context.played < SONG_COUNT ? { target: "#room.titleShown" } : undefined,
            END: { target: "#room.finished", meta: { requirements: ["F17"] } },
            DEMO_START: { target: "demo", meta: { requirements: ["F19", "例外44"] } },
          },
        },
        demo,
      },
    },
    titleShown: {
      meta: { requirements: ["F7", "未決事項2"] },
      on: {
        BET_START: { target: "betting", meta: { requirements: ["F10"] } },
        UNDO: { target: "waiting", meta: { requirements: ["例外20"] } },
      },
    },
    betting: {
      meta: { requirements: ["F6", "F9", "F10", "F21"] },
      on: {
        BET: { context: ({ context }) => ({ bets: context.bets + 1 }), meta: { requirements: ["F9", "例外15"] } },
        GRACE_BET: { context: ({ context }) => ({ bets: context.bets + 1 }), meta: { requirements: ["例外12"] } },
        UNDO_CHIP: ({ context }) => (context.bets > 0 ? { context: { bets: context.bets - 1 } } : undefined),
        DEADLINE: { target: "locked", meta: { requirements: ["F10", "例外6", "例外50"] } },
        LATE_BET: { target: "locked", meta: { requirements: ["例外10"] } },
        ABORT: { target: "titleShown", context: endRound, meta: { requirements: ["例外14", "例外21"] } },
      },
    },
    locked: {
      meta: { requirements: ["F10", "例外5"] },
      on: {
        REVEAL: {
          target: "revealed",
          context: ({ context }) => ({ played: context.played + 1 }),
          meta: { requirements: ["F11", "F18"] },
        },
        ABORT: { target: "titleShown", context: endRound, meta: { requirements: ["例外21", "例外22"] } },
      },
    },
    revealed: {
      meta: { requirements: ["F11", "F14", "例外49"] },
      initial: "main",
      states: {
        main: {
          on: {
            UNDO: {
              target: "#room.locked",
              context: ({ context }) => ({ played: context.played - 1 }),
              meta: { requirements: ["例外22", "例外25"] },
            },
            NEXT_SONG: ({ context }) =>
              context.played < SONG_COUNT ? { target: "#room.titleShown", context: endRound } : undefined,
            CHANGE_ARTIST: {
              target: "#room.waiting",
              context: { artist: true, ...endRound },
              meta: { requirements: ["F15", "F16"] },
            },
            FINAL: ({ context }) =>
              context.played >= SONG_COUNT ? { target: "#room.finished", context: endRound } : undefined,
            END: { target: "#room.finished", context: endRound, meta: { requirements: ["F17"] } },
            DEMO_START: { target: "demo", meta: { requirements: ["F19", "例外44"] } },
          },
        },
        demo,
      },
    },
    finished: {
      meta: { requirements: ["F12"] },
      on: {
        UNDO: { target: "waiting", meta: { requirements: ["例外24"] } },
        // 同じメンバーと設定で新しいゲーム（案）
        PLAY_AGAIN: { target: "lobby", context: { played: 0, artist: false } },
        CLOSE: { target: "closed" },
      },
    },
    closed: { meta: { requirements: ["例外24"] } },
  },
});

type ModelSnapshot = SnapshotFrom<typeof roomModel>;

function phaseOf(value: StateValue) {
  if (typeof value === "string") return { phase: value, demo: null };
  const [phase, inner] = Object.entries(value)[0]!;
  return { phase, demo: typeof inner === "object" ? (Object.values(inner)[0] as string) : null };
}

/** 画面に見えるものだけ。ラウンドの数え方は契約から（開示した曲 + いまの曲）。 */
function project(snapshot: ModelSnapshot) {
  const { phase, demo } = phaseOf(snapshot.value);
  const { members, teams, played, bets, demoBets } = snapshot.context;
  const playing = phase === "titleShown" || phase === "betting" || phase === "locked";
  return {
    phase,
    demo: demo && { phase: demo, bets: demoBets },
    round: played + (playing ? 1 : 0),
    members,
    teams,
    bets,
  };
}

/** 曲数ぶん流せるよう、どちらの歌手にも5曲ずつ持たせる。 */
const modelDatasets: Dataset[] = ["x", "y"].map((id) => ({
  schemaVersion: 1,
  artist: { id, name: id },
  words: [
    { id: `${id}-w1`, text: "夏", odds: 2 },
    { id: `${id}-w2`, text: "涙", odds: 5 },
  ],
  songs: Array.from({ length: SONG_COUNT }, (_, i) => ({
    id: `${id}${i + 1}`,
    title: `${id}${i + 1}`,
    answers: [`${id}-w1`],
  })),
}));

const sut: TestSut<ModelSnapshot, Parameters<typeof roomModel.transition>[1]> = {
  create: () => {
    const { deps, clock } = testDeps(modelDatasets);
    const settings = { initialCoins: 1000, songCount: SONG_COUNT, betSeconds: 15 } as const;
    const core = RoomCore.create(deps, { code: "0000", settings });
    const members: string[] = [];
    let opCount = 0;
    const host = () => members[0] ?? "nobody";
    const admin = (action: AdminAction, version = core.view().version) =>
      core.handle(host(), { type: "admin", expectedVersion: version, action });
    const bet = (wordId: string) =>
      core.handle(host(), { type: "bet.place", opId: `${host()}:${++opCount}`, wordId, amount: 10 });
    const word = () => `${core.view().artistId ?? "x"}-w1`;
    const song = () => {
      const { artistId, playedSongIds } = core.view();
      const dataset = modelDatasets.find((d) => d.artist.id === artistId) ?? modelDatasets[0]!;
      return (dataset.songs.find((s) => !playedSongIds.includes(s.id)) ?? dataset.songs[0]!).id;
    };
    const at = (time: number) => (clock.now = Math.max(clock.now, time));

    return {
      send: (event) => {
        switch (event.type) {
          case "JOIN": {
            const joined = core.join({ nickname: `m${members.length + 1}`, teamId: "t1" });
            if ("pass" in joined) members.push(joined.pass.memberId);
            return;
          }
          case "UPDATE_SETTINGS":
            return void admin({ kind: "updateSettings", settings });
          case "ADD_TEAM":
            return void admin({ kind: "addTeam" });
          case "START":
            return void admin({ kind: "startGame" });
          case "DEMO_START":
          case "DEMO_REVEAL":
          case "DEMO_RETRY":
          case "DEMO_END":
            return void admin({
              kind: (
                {
                  DEMO_START: "demoStart",
                  DEMO_REVEAL: "demoReveal",
                  DEMO_RETRY: "demoRetry",
                  DEMO_END: "demoEnd",
                } as const
              )[event.type],
            });
          case "DEMO_BET":
            return void bet("d1");
          case "CHANGE_ARTIST":
            return void admin({ kind: "changeArtist", artistId: core.view().artistId === "x" ? "y" : "x" });
          case "SHOW_TITLE":
            return void admin({ kind: "showTitle", songId: song() });
          case "NEXT_SONG":
            return void admin({ kind: "nextSong", songId: song() });
          case "BET_START":
            return void admin({ kind: "betStart" });
          case "BET":
            return void bet(word());
          case "GRACE_BET":
            at(core.view().deadline! + GRACE_MS - 1);
            return void bet(word());
          case "LATE_BET":
            at(core.view().deadline! + GRACE_MS);
            return void bet(word());
          case "UNDO_CHIP": {
            const mine = core.view().bets.filter((b) => b.memberId === host());
            core.handle(host(), {
              type: "bet.undo",
              opId: `${host()}:${++opCount}`,
              target: mine.at(-1)?.opId ?? "none",
            });
            return;
          }
          case "DEADLINE":
            at(core.alarmAt()!);
            return void core.deadline();
          case "ABORT":
          case "REVEAL":
          case "UNDO":
          case "FINAL":
          case "END":
          case "PLAY_AGAIN":
          case "CLOSE":
            return void admin({
              kind: (
                {
                  ABORT: "abort",
                  REVEAL: "reveal",
                  UNDO: "undo",
                  FINAL: "final",
                  END: "end",
                  PLAY_AGAIN: "playAgain",
                  CLOSE: "close",
                } as const
              )[event.type],
            });
          case "STALE":
            return void admin({ kind: "end" }, core.view().version + 1);
        }
      },
      read: () => {
        const view = core.view();
        return {
          phase: view.phase,
          demo: view.demo && { phase: view.demo.phase, bets: view.demo.bets.length },
          round: view.round,
          members: view.members.length,
          teams: view.teams.length,
          bets: view.bets.length,
        };
      },
    };
  },
  projectModel: project,
};

/** 増え続ける値を区切る。開始は1人・3チームのロビーからだけ広げる。 */
const stopWhen = ({ context }: ModelSnapshot) =>
  context.members > 1 || context.teams > 3 || context.bets > 1 || context.demoBets > 1;

/** 受け付けない操作を送っても何も変わらないことを、局面ごとに確かめる（曲は1曲目までに絞る）。 */
const early = ({ snapshot }: { snapshot: ModelSnapshot }) => snapshot.context.played <= 1;

describe("ルームの進行（モデル）", () => {
  it("全部の遷移と状態を、画面に見えるものと突き合わせて通る", async () => {
    const { coverage, results } = await testPaths(roomModel, {
      pathGenerator: "edges",
      sut,
      stopWhen,
      checkUnhandled: {
        // 開始後の参加（例外34、40、46）
        JOIN: early,
        // 受付中でないチップ（未決事項2）。置けるのは参加した人だけ
        BET: (probe) => probe.snapshot.context.members > 0 && early(probe),
        // 取り消しは直前の1段階だけ（例外25）
        UNDO: early,
        // デモ中は本番を進めない（例外41、47）、曲名表示から締切まではデモを開けない（例外44）
        SHOW_TITLE: early,
        END: early,
        REVEAL: early,
        DEMO_START: early,
        // 曲数に達したら次の曲は出せず、達するまでは最終結果に進めない（例外49）
        NEXT_SONG: true,
        FINAL: true,
        START: early,
      },
    });
    assertTestCoverage(coverage, { transitions: 1, stateNodes: 1, unknown: "fail", sutComparisons: 1 });
    expect(coverage.requirements.uncovered).toEqual([]);
    expect(results.every((r) => r.passed)).toBe(true);
  }, 120_000);

  it("1曲目の開示までは、単純な道（同じ状態を2度通らない道）を全部通る", async () => {
    // 曲を重ねると道の数が指数で増える（2曲目までで25万本）ので、1曲目で区切る
    const { results } = await testPaths(roomModel, {
      pathGenerator: "simple",
      sut,
      stopWhen: (snapshot) => stopWhen(snapshot) || snapshot.context.played > 0,
    });
    expect(results.length).toBeGreaterThan(500);
  }, 120_000);
});
