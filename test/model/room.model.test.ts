/**
 * ルームの進行のモデルのテスト（参加者の目）。
 * モデルは要件定義書の「ルーム（ゲーム全体）の状態」の表、例外の表、「コインの持ち方」から書いた。実装は見ていない。
 * 要件にない決めごとを実装から取ったところには「（設計）」と書いた。
 * 要件の数（チームの上限、猶予の3秒、救済の100枚、チップの額）は実装から読み込まず、ここに書く。
 */
import { assertTestCoverage, propertyTest, testPaths } from "@xstate/test";
import * as fc from "fast-check";
import * as v from "valibot";
import type { TestSut } from "@xstate/test";
import { describe, expect, it } from "vite-plus/test";
import { createMachine, types } from "xstate";
import type { SnapshotFrom, StateValue } from "xstate";
import { restoreRoomCore } from "../../src/server/room/service/room-core";
import { SavedRoomSchema } from "../../src/server/room/usecase/saved";
import type { Outgoing } from "../../src/server/room/usecase/commands";
import { datasetOf } from "../../src/shared/dataset";
import type { Dataset } from "../../src/shared/dataset";
import type { AdminAction, ClientMessage } from "../../src/shared/protocol";
import type { Chip as ChipAmount, Settings } from "../../src/shared/rules";
import { admin, createRoom, joinAsHost, lock, place, undoChip } from "../fixtures";

/** チップの額面（用語の「チップ」）。 */
const CHIPS = [10, 50, 100, 500];
/** 締切時刻のあとも受け付ける時間（未決事項6）。 */
const GRACE_MS = 3000;
/** 残高が尽きたチームに次の曲名表示で配る額（例外36）。 */
const RESCUE_COINS = 100;
/** チームの上限と下限（設計。要件は数を決めていない。12/8 に司会者が2〜5で増やす・減らすと決めた）。 */
const MAX_TEAMS = 5;
const MIN_TEAMS = 2;
/** 当たりのワードのオッズ。下の SUT のデータセットに合わせる。 */
const HIT_ODDS = 2.5;

/** SUT の設定。曲数はいちばん少ない5曲。初期コインは500にし、1枚目の500で残高が尽きるようにする。 */
const settings: Settings = { initialCoins: 500, songCount: 5, betSeconds: 15 };
const SONG_COUNT = settings.songCount;
/** 設定の変更（F20）で選ぶ初期コイン。 */
const NEW_INITIAL_COINS = 1500;

/** 残高で置けるいちばん大きいチップ。SUT もこの額を置く。 */
const fitting = (balance: number) => CHIPS.findLast((chip) => chip <= balance);
/** 残高を超えるいちばん小さいチップ。 */
const exceeding = (balance: number) => CHIPS.find((chip) => chip > balance);

type Requirements = { requirements?: string | string[] };
/** 賭けの操作に端末が受け取る返事。 */
type Reply = "applied" | "insufficient" | "closed" | "notYours";
/** いまの曲に置かれたチップ1枚。全員チーム1にいる。`mine` は1人目（司会者）が置いたもの。 */
type Chip = { amount: number; mine: boolean; hit: boolean };
type Context = {
  /** 参加した人の名前（参加順）。全員チーム1を選ぶ。 */
  members: string[];
  /** 設定の初期コイン。 */
  initialCoins: number;
  /** チームごとの残高。チームの数もここから数える。 */
  coins: number[];
  /** 歌手を選んだか。曲名を出す前に要る。 */
  artist: boolean;
  /** 開示まで済んだ曲の数。 */
  played: number;
  chips: Chip[];
  /** 曲名を出す前の残高。曲名表示の取り消しで、救済で配った分も戻す（設計）。 */
  beforeTitle: number[];
  /** 開示の前の残高。開示の取り消しで戻す。 */
  beforeReveal: number[];
  /** デモの盤面に置かれたチップの枚数。 */
  demoBets: number;
  /** 直前の賭けの操作への返事。 */
  reply: Reply | null;
};
const none = types<{}>();

const add = (coins: number[], amount: number) => coins.map((coin, i) => (i === 0 ? coin + amount : coin));
const staked = (chips: Chip[]) => chips.reduce((sum, chip) => sum + chip.amount, 0);
/** 残高が最小のチップより少ないチームに救済を配る（例外36。要件は0枚のとき、1枚も置けないときに広げたのは設計）。 */
const rescue = (coins: number[]) => coins.map((coin) => (coin < CHIPS[0]! ? RESCUE_COINS : coin));
/** 同じチームの同じ名前には、2から順に空いている番号を付ける（例外33）。 */
function numbered(members: string[], name: string) {
  let n = 2;
  while (members.includes(`${name}${n}`)) n += 1;
  return members.includes(name) ? `${name}${n}` : name;
}

/** デモは本番と別の層。入る前の局面の下に置き、終えたらその局面の main に戻る。 */
const demo = {
  meta: { requirements: ["F19", "例外43"] },
  initial: "practicing",
  on: {
    DEMO_END: { target: "main", context: { demoBets: 0 }, meta: { requirements: ["F19", "例外43"] } },
  },
  states: {
    practicing: {
      on: {
        DEMO_BET: {
          to: ({ context }: { context: Context }) => {
            // 参加証のない端末は送れない（設計）
            if (context.members.length === 0) return;
            return { context: { demoBets: context.demoBets + 1, reply: "applied" as const } };
          },
          meta: { requirements: ["F19"] },
        },
        DEMO_REVEAL: { target: "practiceRevealed", meta: { requirements: ["F19"] } },
      },
    },
    practiceRevealed: {
      // 練習用のコインを配り直す
      on: { DEMO_RETRY: { target: "practicing", context: { demoBets: 0 }, meta: { requirements: ["F19"] } } },
    },
  },
};

/** 開示を取り消して、開示の前の残高に戻す（例外22）。 */
const unreveal = ({ context }: { context: Context }) => ({
  played: context.played - 1,
  coins: context.beforeReveal,
  beforeReveal: [],
});
/**
 * 開示から入ったデモ。デモを開いたまま開示を取り消せる（例外45）。デモの局面はそのままで、下の局面だけ受付終了に戻る。
 */
const revealedDemo = {
  ...demo,
  states: {
    practicing: {
      on: {
        ...demo.states.practicing.on,
        UNDO: { target: "#room.locked.demo.practicing", context: unreveal, meta: { requirements: ["例外45"] } },
      },
    },
    practiceRevealed: {
      on: {
        ...demo.states.practiceRevealed.on,
        UNDO: { target: "#room.locked.demo.practiceRevealed", context: unreveal, meta: { requirements: ["例外45"] } },
      },
    },
  },
};

/** 曲名を出す（待機からと、開示のあとの次の曲）。救済はここで配る。 */
const toTitle = (context: Context) => ({
  chips: [],
  beforeTitle: context.coins,
  coins: rescue(context.coins),
  beforeReveal: [],
});
/** 開示の画面を離れる。いまの曲のチップは消える。 */
const leaveRevealed = { chips: [], beforeTitle: [], beforeReveal: [] };
/** 中断で、置いたチップを全部それぞれのチームに戻す（例外14、21）。 */
const refund = ({ context }: { context: Context }) => ({ chips: [], coins: add(context.coins, staked(context.chips)) });

export const roomModel = createMachine({
  id: "room",
  schemas: {
    context: types<Context>(),
    meta: types<Requirements>(),
    events: {
      /** 1人目のニックネームと同じ名前（duplicate）か、別の名前（new）でチーム1に入る。 */
      JOIN: types<{ name: "new" | "duplicate" }>(),
      /** 1人目がニックネームを変える。 */
      UPDATE_MEMBER: none,
      UPDATE_SETTINGS: none,
      ADD_TEAM: none,
      /** 最後のチーム（誰も入っていない）を減らす。メンバーはみなチーム1に入る。 */
      REMOVE_TEAM: none,
      START: none,
      DEMO_START: none,
      DEMO_BET: none,
      DEMO_REVEAL: none,
      DEMO_RETRY: none,
      DEMO_END: none,
      CHANGE_ARTIST: none,
      SHOW_TITLE: none,
      BET_START: none,
      /** 残高で足りる（fits）か足りない（exceeds）チップを、当たりか外れのワードに置く。`who` は置く人（other は2人目）。 */
      BET: types<{ amount: "fits" | "exceeds"; word: "hit" | "miss"; who: "mine" | "other" }>(),
      /** 置いたチップと同じ操作番号でもう一度送る。 */
      RESEND: none,
      /** 締切時刻のあと、猶予の3秒のうちに届いたチップ。 */
      GRACE_BET: none,
      /** 締切時刻から3秒を過ぎて届いたチップ（アラームより先に届いた）。 */
      LATE_BET: none,
      /** 1人目が、自分（mine）か2人目（other）の最後のチップを外す。 */
      UNDO_CHIP: types<{ whose: "mine" | "other" }>(),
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
      /** サーバーが休止から起きて、保存したルームを戻す。 */
      RESTORE: none,
    },
  },
  context: {
    members: [],
    initialCoins: settings.initialCoins,
    // 既定は3チーム（未決事項24）。開始まで残高はない
    coins: [0, 0, 0],
    artist: false,
    played: 0,
    chips: [],
    beforeTitle: [],
    beforeReveal: [],
    demoBets: 0,
    reply: null,
  },
  on: {
    // 司会者のほかの端末が先に進めていたら何も変えない（例外18、19）
    STALE: { context: {}, meta: { requirements: ["例外18", "例外19"] } },
    // 休止から起きても局面、賭け、点数は消えない（例外7）
    RESTORE: { context: {}, meta: { requirements: ["例外7", "F13"] } },
    // 受付中でないチップは置けない（未決事項2、例外10）
    BET: {
      to: ({ context }) => {
        if (context.members.length === 0) return;
        return { context: { reply: "closed" as const } };
      },
      meta: { requirements: ["未決事項2", "例外10"] },
    },
    // 締め切ったあとは外せない（未決事項25）
    UNDO_CHIP: {
      to: ({ context, event }) => {
        if (!context.chips.some((chip) => chip.mine === (event.whose === "mine"))) return;
        return { context: { reply: "closed" as const } };
      },
      meta: { requirements: ["未決事項25"] },
    },
    // 処理済みの操作番号は二重に置かず、同じ返事を返す（例外17）
    RESEND: {
      to: ({ context }) => {
        if (!context.chips.some((chip) => chip.mine)) return;
        return { context: { reply: "applied" as const } };
      },
      meta: { requirements: ["例外17"] },
    },
  },
  initial: "lobby",
  states: {
    lobby: {
      meta: { requirements: ["F4", "F20", "例外48"] },
      initial: "main",
      on: {
        // ロビーとゲーム開始前のデモのあいだだけ入れる。同じ名前には番号を付ける（例外33）
        JOIN: {
          to: ({ context, event }) => {
            if (event.name === "duplicate") {
              return { context: { members: [...context.members, numbered(context.members, context.members[0]!)] } };
            }
            return { context: { members: [...context.members, `m${context.members.length + 1}`] } };
          },
          meta: { requirements: ["F4", "例外33"] },
        },
        UPDATE_MEMBER: {
          to: ({ context }) => {
            if (context.members.length === 0) return;
            return { context: { members: ["改名", ...context.members.slice(1)] } };
          },
          meta: { requirements: ["例外48"] },
        },
        // 全チームのコインを設定の初期コインにする。デモを開いていたら閉じる（例外42、43）
        START: {
          to: ({ context }) => {
            if (context.members.length === 0) return;
            return {
              target: "waiting",
              context: { coins: context.coins.map(() => context.initialCoins), demoBets: 0 },
            };
          },
          meta: { requirements: ["F4", "未決事項9", "例外42", "例外43"] },
        },
        // チームを作れるのはロビーのとき（デモ中を含む。未決事項18）
        ADD_TEAM: {
          to: ({ context }) => {
            if (context.coins.length >= MAX_TEAMS) return;
            return { context: { coins: [...context.coins, 0] } };
          },
          meta: { requirements: ["未決事項18", "未決事項24"] },
        },
      },
      states: {
        main: {
          on: {
            UPDATE_SETTINGS: {
              context: { initialCoins: NEW_INITIAL_COINS },
              meta: { requirements: ["F20"] },
            },
            // 減らせるのはロビーのとき（デモ中は除く）で、2チームより少なくはできない
            REMOVE_TEAM: {
              to: ({ context }) => {
                if (context.coins.length <= MIN_TEAMS) return;
                return { context: { coins: context.coins.slice(0, -1) } };
              },
              meta: { requirements: ["未決事項18", "未決事項24"] },
            },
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
            // 歌手を選ぶまで、また曲数に達したら曲名を出せない（未決事項15、例外32、49）
            SHOW_TITLE: {
              to: ({ context }) => {
                if (!context.artist || context.played >= SONG_COUNT) return;
                return { target: "#room.titleShown", context: toTitle(context) };
              },
              meta: { requirements: ["F7", "例外32", "例外36"] },
            },
            END: { target: "#room.finished", meta: { requirements: ["未決事項12"] } },
            DEMO_START: { target: "demo", meta: { requirements: ["F19", "例外44"] } },
          },
        },
        demo,
      },
    },
    titleShown: {
      meta: { requirements: ["F7", "未決事項2", "例外36"] },
      on: {
        BET_START: { target: "betting", meta: { requirements: ["F10"] } },
        // 救済で配った分も戻す（設計）
        UNDO: {
          target: "waiting",
          context: ({ context }) => ({ coins: context.beforeTitle, beforeTitle: [] }),
          meta: { requirements: ["例外20"] },
        },
      },
    },
    betting: {
      meta: { requirements: ["F6", "F9", "F10", "F21", "F22"] },
      on: {
        // 残高を超えるチップは置かない（例外16）
        BET: {
          to: ({ context, event }) => {
            if (event.amount === "exceeds") return { context: { reply: "insufficient" as const } };
            const amount = fitting(context.coins[0]!);
            if (amount === undefined) return;
            const chip = { amount, mine: event.who === "mine", hit: event.word === "hit" };
            return {
              context: {
                chips: [...context.chips, chip],
                coins: add(context.coins, -amount),
                reply: "applied" as const,
              },
            };
          },
          meta: { requirements: ["F6", "F9", "例外15", "例外16"] },
        },
        // 締切時刻のあとでも猶予のうちに届いた操作は受け付ける（未決事項6、例外12）
        GRACE_BET: {
          to: ({ context }) => {
            const amount = fitting(context.coins[0]!);
            if (amount === undefined) return;
            const chip = { amount, mine: true, hit: true };
            return {
              context: {
                chips: [...context.chips, chip],
                coins: add(context.coins, -amount),
                reply: "applied" as const,
              },
            };
          },
          meta: { requirements: ["未決事項6", "例外12"] },
        },
        // 自分の最後のチップから外す。ほかの人のチップは外せない（例外38）
        UNDO_CHIP: {
          to: ({ context, event }) => {
            if (!context.chips.some((chip) => chip.mine === (event.whose === "mine"))) return;
            if (event.whose === "other") return { context: { reply: "notYours" as const } };
            const index = context.chips.findLastIndex((chip) => chip.mine);
            const chips = context.chips.filter((_, i) => i !== index);
            return {
              context: { chips, coins: add(context.coins, context.chips[index]!.amount), reply: "applied" as const },
            };
          },
          meta: { requirements: ["F22", "未決事項25", "例外38"] },
        },
        DEADLINE: { target: "locked", meta: { requirements: ["F10", "例外6", "例外50"] } },
        LATE_BET: { target: "locked", context: { reply: "closed" }, meta: { requirements: ["例外10"] } },
        ABORT: { target: "titleShown", context: refund, meta: { requirements: ["例外14", "例外21"] } },
      },
    },
    locked: {
      meta: { requirements: ["F10", "例外5"] },
      initial: "main",
      states: {
        main: {
          on: {
            // 当たりのワードのチップに額 × オッズを払い戻す。外れは戻らない（F8、F11）
            REVEAL: {
              target: "#room.revealed",
              context: ({ context }) => ({
                played: context.played + 1,
                beforeReveal: context.coins,
                coins: add(context.coins, staked(context.chips.filter((chip) => chip.hit)) * HIT_ODDS),
              }),
              meta: { requirements: ["F8", "F11", "F18"] },
            },
            ABORT: { target: "#room.titleShown", context: refund, meta: { requirements: ["例外21"] } },
          },
        },
        // 開示から入ったデモの中で開示を取り消したときだけ来る。デモを終えるまで本番は進めない（設計）
        demo,
      },
    },
    revealed: {
      meta: { requirements: ["F11", "F14", "F18", "例外49"] },
      initial: "main",
      states: {
        main: {
          on: {
            UNDO: { target: "#room.locked", context: unreveal, meta: { requirements: ["例外22", "未決事項19"] } },
            NEXT_SONG: {
              to: ({ context }) => {
                if (context.played >= SONG_COUNT) return;
                return { target: "#room.titleShown", context: toTitle(context) };
              },
              meta: { requirements: ["F14", "例外36", "例外49"] },
            },
            CHANGE_ARTIST: {
              target: "#room.waiting",
              context: { artist: true, ...leaveRevealed },
              meta: { requirements: ["F15", "F16"] },
            },
            FINAL: {
              to: ({ context }) => {
                if (context.played < SONG_COUNT) return;
                return { target: "#room.finished", context: leaveRevealed };
              },
              meta: { requirements: ["F12", "例外49"] },
            },
            END: { target: "#room.finished", context: leaveRevealed, meta: { requirements: ["未決事項12"] } },
            DEMO_START: { target: "demo", meta: { requirements: ["F19", "例外44"] } },
          },
        },
        demo: revealedDemo,
      },
    },
    finished: {
      meta: { requirements: ["F12"] },
      on: {
        UNDO: { target: "waiting", meta: { requirements: ["例外24"] } },
        // 同じメンバー、チーム、設定で新しいゲーム（案）
        // 残高は開始のときに配り直すので、ロビーではまだない。選んだ歌手はそのまま（設計）
        PLAY_AGAIN: {
          target: "lobby",
          context: ({ context }) => ({ played: 0, coins: context.coins.map(() => 0) }),
          meta: { requirements: ["F12"] },
        },
        CLOSE: { target: "closed", meta: { requirements: ["例外24"] } },
      },
    },
    closed: { meta: { requirements: ["例外24"] } },
  },
});

type ModelSnapshot = SnapshotFrom<typeof roomModel>;
type ModelEvent = Parameters<typeof roomModel.transition>[1];

/** 中身のいらない司会者の操作のイベントと、送る操作。 */
const ADMIN_KIND = {
  ADD_TEAM: "addTeam",
  REMOVE_TEAM: "removeTeam",
  START: "startGame",
  DEMO_START: "demoStart",
  DEMO_REVEAL: "demoReveal",
  DEMO_RETRY: "demoRetry",
  DEMO_END: "demoEnd",
  BET_START: "betStart",
  ABORT: "abort",
  REVEAL: "reveal",
  UNDO: "undo",
  FINAL: "final",
  END: "end",
  PLAY_AGAIN: "playAgain",
  CLOSE: "close",
} as const;

/** 中身のいらない司会者の操作（ADMIN_KIND）のイベント。 */
type AdminEvent = Extract<ModelEvent, { type: keyof typeof ADMIN_KIND }>;
const isAdmin = (event: ModelEvent): event is AdminEvent => event.type in ADMIN_KIND;

function phaseOf(value: StateValue) {
  if (typeof value === "string") return { phase: value, demo: null };
  const [phase, inner] = Object.entries(value)[0]!;
  return { phase, demo: typeof inner === "object" ? (Object.values(inner)[0] as string) : null };
}

/**
 * 画面に見えるものだけ。ラウンドの番号は端末が開示した曲の数から出すので、その数を比べる。
 * 残高はロビーの画面（S3）に出ないので、ロビーでは比べない。
 */
function project(snapshot: ModelSnapshot) {
  const { phase, demo: demoPhase } = phaseOf(snapshot.value);
  const { context } = snapshot;
  return {
    phase,
    demo: demoPhase && { phase: demoPhase, bets: context.demoBets },
    played: context.played,
    members: context.members,
    teams: context.coins.length,
    initialCoins: context.initialCoins,
    coins: phase === "lobby" ? null : context.coins,
    bets: context.chips.map((chip) => chip.amount),
    reply: context.reply,
    // どの状態も、保存して読み直すときの検査（SavedRoomSchema）を通る
    savable: true,
  };
}

/** 曲数ぶん流せるよう、どちらの歌手にも5曲ずつ持たせる。w1 はどの曲でも当たり、w2 は外れ。 */
const modelDatasets: Dataset[] = ["x", "y"].map((id) => ({
  schemaVersion: 1,
  artist: { id, name: id },
  words: [
    { id: `${id}-w1`, text: "夏", odds: HIT_ODDS },
    { id: `${id}-w2`, text: "涙", odds: 5 },
  ],
  songs: Array.from({ length: SONG_COUNT }, (_, i) => ({
    id: `${id}${i + 1}`,
    title: `${id}${i + 1}`,
    answers: [`${id}-w1`],
  })),
}));

/** 賭けの操作の返事。 */
function replyOf(out: Outgoing[]): Reply | null {
  for (const { message } of out) {
    if (message.type === "bet.applied") return "applied";
    if (message.type === "bet.rejected") return message.reason as Reply;
  }
  return null;
}

const sut: TestSut<ModelSnapshot, ModelEvent> = {
  create: () => {
    const room = createRoom(settings, modelDatasets);
    // 進めるのは、どのチームにも入らない司会者（モデルのメンバーには数えない）。司会者はルームに1人だけ
    const mc = joinAsHost(room.core, "司会", null);
    const members: string[] = [];
    let opCount = 0;
    let reply: Reply | null = null;
    /** 置いたチップのメッセージ（送り直しに使う）。 */
    const sent = new Map<string, ClientMessage>();
    const host = () => members[0] ?? "nobody";
    /** チームに入っているメンバー（司会者を除く）。 */
    const players = () => room.core.view().members.filter((member) => member.teamId !== null);
    const go = (action: AdminAction) => room.core.handle(mc, admin(room.core, action));
    const betOp = (by: string, message: ClientMessage) => {
      reply = replyOf(room.core.handle(by, message));
    };
    const balance = () => room.core.view().teams[0]!.coins;
    const word = (hit: boolean) => `${room.core.view().artistId ?? "x"}-${hit ? "w1" : "w2"}`;
    const bet = (by: string, wordId: string, amount: number) => {
      opCount += 1;
      const opId = `${by}:${opCount}`;
      sent.set(opId, place(opId, wordId, amount as ChipAmount));
      betOp(by, sent.get(opId)!);
    };
    const song = () => {
      const { artistId, playedSongIds } = room.core.view();
      const dataset = datasetOf(modelDatasets, artistId) ?? modelDatasets[0]!;
      return (dataset.songs.find((each) => !playedSongIds.includes(each.id)) ?? dataset.songs[0]!).id;
    };
    const at = (time: number) => (room.clock.now = Math.max(room.clock.now, time));
    const lastChip = (memberId: string) => room.core.view().bets.findLast((b) => b.memberId === memberId)?.opId;

    return {
      send: (event) => {
        if (isAdmin(event)) {
          go({ kind: ADMIN_KIND[event.type] });
          return;
        }
        switch (event.type) {
          case "JOIN": {
            const names = players().map((member) => member.nickname);
            const nickname = event.name === "new" ? `m${names.length + 1}` : names[0]!;
            const joined = room.core.join({ nickname, teamId: "t1" });
            if ("pass" in joined) members.push(joined.pass.memberId);
            return;
          }
          case "UPDATE_MEMBER":
            room.core.handle(host(), { type: "member.update", nickname: "改名" });
            return;
          case "UPDATE_SETTINGS":
            go({ kind: "updateSettings", settings: { initialCoins: NEW_INITIAL_COINS } });
            return;
          case "DEMO_BET":
            bet(host(), "d1", CHIPS[0]!);
            return;
          case "CHANGE_ARTIST":
            go({ kind: "changeArtist", artistId: room.core.view().artistId === "x" ? "y" : "x" });
            return;
          case "SHOW_TITLE":
            go({ kind: "showTitle", songId: song() });
            return;
          case "NEXT_SONG":
            go({ kind: "nextSong", songId: song() });
            return;
          case "BET": {
            const amount = event.amount === "fits" ? fitting(balance()) : exceeding(balance());
            bet(event.who === "mine" ? host() : members[1]!, word(event.word === "hit"), amount ?? CHIPS[0]!);
            return;
          }
          case "RESEND":
            betOp(host(), sent.get(lastChip(host())!)!);
            return;
          case "GRACE_BET":
            at(room.core.view().deadline! + GRACE_MS - 1);
            bet(host(), word(true), fitting(balance())!);
            return;
          case "LATE_BET":
            at(room.core.view().deadline! + GRACE_MS);
            bet(host(), word(true), fitting(balance()) ?? CHIPS[0]!);
            return;
          case "UNDO_CHIP": {
            const target = lastChip(event.whose === "mine" ? host() : members[1]!)!;
            opCount += 1;
            betOp(host(), undoChip(`${host()}:${opCount}`, target));
            return;
          }
          case "DEADLINE":
            lock(room);
            return;
          case "STALE": {
            // 司会者のほかの端末が先に進めたあとの、ひとつ前の版番号。まだ一度も進んでいなければ（版 0）、ない版番号で代える
            const { version } = room.core.view();
            room.core.handle(mc, {
              ...admin(room.core, { kind: "end" }),
              expectedVersion: version > 0 ? version - 1 : version + 1,
            });
            return;
          }
          case "RESTORE":
            room.core = restoreRoomCore(room.deps, JSON.parse(JSON.stringify(room.core.save())))!;
        }
      },
      read: () => {
        const view = room.core.view();
        return {
          phase: view.phase,
          demo: view.demo && { phase: view.demo.phase, bets: view.demo.bets.length },
          played: view.played,
          members: players().map((member) => member.nickname),
          teams: view.teams.length,
          initialCoins: view.settings.initialCoins,
          coins: view.phase === "lobby" ? null : view.teams.map((t) => t.coins),
          bets: view.bets.map((b) => b.amount),
          reply,
          savable: v.safeParse(SavedRoomSchema, JSON.parse(JSON.stringify(room.core.save()))).success,
        };
      },
    };
  },
  projectModel: project,
};

const inDemo = (snapshot: ModelSnapshot) => phaseOf(snapshot.value).demo !== null;

/**
 * 入力の種類（スキルの cases）。具体的な額は SUT が残高から決める。
 * 受付中でない局面の賭けは、種類を1つに絞る（どれも closed で同じ）。デモの盤面には本番のチップを置けない。
 */
const cases = {
  // 同じ名前は、1人目がいるときだけ
  JOIN: (snapshot: ModelSnapshot) => [
    { name: "new" as const },
    ...(snapshot.context.members.length > 0 ? [{ name: "duplicate" as const }] : []),
  ],
  BET: (snapshot: ModelSnapshot) => {
    const { members, coins } = snapshot.context;
    if (members.length === 0 || inDemo(snapshot)) return [];
    const mine = { word: "hit" as const, who: "mine" as const };
    if (!snapshot.matches("betting")) return [{ amount: "fits" as const, ...mine }];
    return [
      ...(fitting(coins[0]!) === undefined
        ? []
        : [
            { amount: "fits" as const, ...mine },
            { amount: "fits" as const, word: "miss" as const, who: "mine" as const },
            ...(members.length > 1 ? [{ amount: "fits" as const, word: "hit" as const, who: "other" as const }] : []),
          ]),
      ...(exceeding(coins[0]!) === undefined ? [] : [{ amount: "exceeds" as const, ...mine }]),
    ];
  },
  UNDO_CHIP: (snapshot: ModelSnapshot) =>
    inDemo(snapshot) ? [] : [{ whose: "mine" as const }, { whose: "other" as const }],
  RESEND: (snapshot: ModelSnapshot) => (inDemo(snapshot) ? [] : [{}]),
};

/**
 * 増え続ける値を区切る。参加は2人まで、チップは2枚まで。
 * ロビーでは、チームを足す、設定を変える、名前を変える・2人目が入る、デモを開く、前のゲームの歌手が残る、のどれか1つまでを広げる。
 * 開始のあとは3チーム、初期コイン500、m1（と m2）だけを広げ、2人目は1曲目、チップは2曲目までにする。
 */
const stopWhen = (snapshot: ModelSnapshot) => {
  const { context } = snapshot;
  if (context.members.length > 2 || context.chips.length > 2 || context.demoBets > 1) return true;
  const renamed = context.members.some((name, i) => name !== `m${i + 1}`);
  if (snapshot.matches("lobby")) {
    const changes = [
      context.coins.length !== 3,
      context.initialCoins !== settings.initialCoins,
      renamed || context.members.length > 1,
    ];
    return [...changes, inDemo(snapshot), context.artist].filter(Boolean).length > 1;
  }
  if (context.coins.length !== 3 || context.initialCoins !== settings.initialCoins || renamed) return true;
  return (context.members.length > 1 && context.played > 0) || (context.chips.length > 0 && context.played > 1);
};

/** 返事は次に通る遷移を変えないので、道を数えるときは同じ状態とみなす。 */
const serializeState = (snapshot: ModelSnapshot) =>
  JSON.stringify([snapshot.value, { ...snapshot.context, reply: null }]);

/** 受け付けない操作を送っても何も変わらないことを、局面ごとに確かめる（曲は1曲目までに絞る）。 */
const early = ({ snapshot }: { snapshot: ModelSnapshot }) => snapshot.context.played <= 1;

/** 受け付けなかった操作（モデルの状態が変わらない）。 */
const refused =
  (type: ModelEvent["type"], where: (snapshot: ModelSnapshot) => boolean) =>
  (step: { event?: { type: string }; snapshot: ModelSnapshot; previousSnapshot?: ModelSnapshot }) =>
    step.event?.type === type && step.snapshot === step.previousSnapshot && where(step.snapshot);
/** 歩み1つ（どの操作で、前と後の局面）。 */
type Step = { event?: ModelEvent; snapshot: ModelSnapshot; previousSnapshot: ModelSnapshot };
const sometimes = (id: string, predicate: (step: Step) => boolean) => ({ type: "sometimes" as const, id, predicate });
const eventIs =
  <T extends ModelEvent["type"]>(type: T, payload: Partial<Extract<ModelEvent, { type: T }>> = {}) =>
  (step: { event?: ModelEvent }) =>
    step.event?.type === type && Object.entries(payload).every(([key, value]) => (step.event as any)[key] === value);

/** 局面の分かれ道と、モデルに遷移のない（受け付けない）操作を、要件の番号で数える。 */
const temporal = [
  sometimes("例外33: 同じ名前に番号を付けた", eventIs("JOIN", { name: "duplicate" })),
  sometimes("例外16: 残高を超えるチップを断った", eventIs("BET", { amount: "exceeds" })),
  sometimes(
    "例外38: ほかの人のチップは外せない",
    (step) => eventIs("UNDO_CHIP", { whose: "other" })(step) && step.snapshot.matches("betting"),
  ),
  sometimes(
    "F8: 外れのワードは払い戻さない",
    (step) => eventIs("REVEAL")(step) && step.previousSnapshot.context.chips.some((chip: Chip) => !chip.hit),
  ),
  sometimes(
    "例外36: 残高が尽きたチームに救済を配った",
    (step) =>
      step.event !== undefined &&
      step.snapshot.context.coins.includes(RESCUE_COINS) &&
      !step.previousSnapshot.context.coins.includes(RESCUE_COINS),
  ),
  sometimes(
    "例外34、40、46: 開始後の参加を断った",
    refused("JOIN", (snapshot) => !snapshot.matches("lobby")),
  ),
  sometimes(
    "例外48: 開始後の名前の変更を断った",
    refused("UPDATE_MEMBER", (snapshot) => !snapshot.matches("lobby")),
  ),
  sometimes(
    "未決事項18、24: 5チームより多くは作れない",
    refused("ADD_TEAM", (snapshot) => snapshot.context.coins.length === MAX_TEAMS),
  ),
  sometimes(
    "未決事項18、24: 2チームより少なくはできない",
    refused("REMOVE_TEAM", (snapshot) => snapshot.matches("lobby") && snapshot.context.coins.length === MIN_TEAMS),
  ),
  sometimes("未決事項18: デモ中はチームを減らせない", refused("REMOVE_TEAM", inDemo)),
  sometimes(
    "未決事項18: 開始後はチームを作れない",
    refused("ADD_TEAM", (snapshot) => !snapshot.matches("lobby")),
  ),
  sometimes(
    "F4: メンバーがいなければ始められない",
    refused("START", (snapshot) => snapshot.context.members.length === 0),
  ),
  sometimes("例外42: デモ中の設定の変更を断った", refused("UPDATE_SETTINGS", inDemo)),
  sometimes(
    "例外25: 取り消しは直前の1段階だけ",
    refused("UNDO", (snapshot) => snapshot.matches("locked") || snapshot.matches("waiting")),
  ),
  sometimes("例外41、47: デモ中は本番を進めない", refused("SHOW_TITLE", inDemo)),
  sometimes(
    "例外44: 曲名表示から締切まではデモを開けない",
    refused("DEMO_START", (snapshot) => snapshot.matches("betting")),
  ),
  sometimes(
    "例外49: 曲数に達したら次の曲は出せない",
    refused("NEXT_SONG", (snapshot) => snapshot.context.played === SONG_COUNT),
  ),
  sometimes(
    "例外49: 曲数に達するまで最終結果に進めない",
    refused("FINAL", (snapshot) => snapshot.context.played < SONG_COUNT),
  ),
  sometimes(
    "未決事項15、例外32: 歌手を選ぶまで曲名を出せない",
    refused("SHOW_TITLE", (snapshot) => !snapshot.context.artist),
  ),
];

describe("ルームの進行（モデル）", () => {
  it("全部の遷移と状態を、画面に見えるものと突き合わせて通る", async () => {
    // Arrange: モデル（roomModel）、SUT（sut。本物の RoomCore と偽の時計）、時相の性質（temporal）はこのファイルの上で用意した

    // Act: モデルの全部の辺を通る道を流し、1手ごとにモデルと SUT の見えるものを突き合わせる
    const { coverage, results } = await testPaths(roomModel, {
      pathGenerator: "edges",
      cases,
      sut,
      stopWhen,
      serializeState,
      failures: true,
      temporal,
      checkUnhandled: {
        // 開始後の参加と名前の変更（例外34、40、46、48）
        JOIN: early,
        UPDATE_MEMBER: early,
        // チームは2から5まで、ロビーのときだけ（未決事項18）。チームに入っているメンバーがいなければ始められない
        ADD_TEAM: early,
        REMOVE_TEAM: early,
        START: early,
        UPDATE_SETTINGS: early,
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
      },
    });

    // Assert: 全部の遷移、状態、要件を通り、時相の性質がどれも成り立ち、どの道も通った
    assertTestCoverage(coverage, {
      transitions: 1,
      transitionTargets: 1,
      stateNodes: 1,
      requirements: 1,
      unknown: "fail",
      sutComparisons: 1,
    });

    expect(coverage.temporal.satisfied).toHaveLength(temporal.length);
    expect(results.every((r) => r.passed)).toBe(true);
  }, 120_000);
});

/** 受け付けない局面でも送る操作（testPaths の checkUnhandled と同じ種類）。ほかは、モデルが受け付ける局面でだけ送る。 */
const SENT_ANYWHERE = new Set<ModelEvent["type"]>([
  "JOIN",
  "UPDATE_MEMBER",
  "ADD_TEAM",
  "REMOVE_TEAM",
  "START",
  "UPDATE_SETTINGS",
  "UNDO",
  "SHOW_TITLE",
  "END",
  "REVEAL",
  "DEMO_START",
  "NEXT_SONG",
  "FINAL",
]);
/** 参加は4人まで（モデルは満員を持たない）。 */
const MAX_JOINED = 4;
const caseOf = cases as Record<string, (snapshot: ModelSnapshot) => object[]>;
/** 操作の種類と中身を、いまの局面で選ぶ。受け付ける局面（handled）を重くし、受け付けない局面（refused）は軽く混ぜる。 */
const choose = (type: ModelEvent["type"], handled: boolean) => ({
  case: handled ? "handled" : "refused",
  weight: handled ? 6 : 1,
  generate: fc.nat(),
  resolve: ({ generated, snapshot }: { generated: unknown; snapshot: ModelSnapshot }) => {
    if (type === "JOIN" && snapshot.context.members.length >= MAX_JOINED) return;
    const payloads = caseOf[type]?.(snapshot) ?? [{}];
    const payload = payloads[(generated as number) % Math.max(payloads.length, 1)];
    if (payload === undefined) return;
    return snapshot.can({ type, ...payload } as ModelEvent) === handled ? payload : undefined;
  },
});
const randomEvents = Object.fromEntries(
  (Object.keys(roomModel.config.schemas!.events) as ModelEvent["type"][]).map((type) => [
    type,
    SENT_ANYWHERE.has(type) ? [choose(type, true), choose(type, false)] : [choose(type, true)],
  ]),
);

describe("ルームの進行（ランダムな順の操作）", () => {
  it("長い操作の列でも、1手ごとに画面に見えるものがモデルと合う", async () => {
    // Arrange: モデルと SUT は上と同じ。道の数を区切る stopWhen を外し、曲を最後まで、チップを何枚でも置ける列を作る

    // Act: 全部の遷移と状態を通るまで、ランダムな操作の列を流す
    const { coverage } = await propertyTest(roomModel, {
      seed: 1,
      events: randomEvents,
      sut,
      maxCommands: 200,
      batchRuns: 25,
      maxRuns: 1000,
      // 先の曲まで進み、チップを多く置いた列を次の列の頭にする
      target: ({ snapshot }: { snapshot: ModelSnapshot }) =>
        snapshot.context.played * 4 + snapshot.context.chips.length,
      frontiers: { strategy: "target" },
      swarm: true,
      until: { transitions: 1, stateNodes: 1, unknown: "fail", runs: 200 },
    });

    // Assert: 全部の遷移と状態を通り、比べた回数がある
    expect(() =>
      assertTestCoverage(coverage, { transitions: 1, stateNodes: 1, unknown: "fail", sutComparisons: 1 }),
    ).not.toThrow();
  }, 600_000);
});
