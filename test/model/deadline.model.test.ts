/**
 * 締め切りと猶予の順番のプロパティテスト。
 * チップ、取り消し、DO のアラームと時間の進みをランダムな順に混ぜ、受け付けた賭けと局面がモデルと合うかを見る。
 * モデルは要件定義書の「締切時刻から猶予の3秒がたつ → 締切。それより遅く届いた賭けは却下」から書いた。
 */
import { withModelTests } from "@xstate/test/vitest";
import * as fc from "fast-check";
import { it as vitestIt } from "vitest";
import { createMachine, types, type SnapshotFrom } from "xstate";
import type { TestSut } from "@xstate/test";
import { RoomCore } from "../../src/server/room-core";
import { GRACE_MS } from "../../src/shared/rules";
import { admin, joinAs, testDeps } from "../fixtures";

const it = withModelTests(vitestIt);

const BET_MS = 15_000;
/** BETスタートからこの時間がたったら締める。ちょうどの時刻は締める側に入れた（契約は「<=」、実装の決め）。 */
const CLOSES_AT = BET_MS + GRACE_MS;

const deadlineModel = createMachine({
  id: "deadline",
  schemas: {
    context: types<{ elapsed: number; bets: number }>(),
    events: {
      BET: types<{}>(),
      UNDO_CHIP: types<{}>(),
      /** DO のアラーム。いつ届くかは決まっていない（休止していれば遅れる）。 */
      ALARM: types<{}>(),
      /** SUT の時計が進んだ。`advance` コマンドから届く。 */
      TICK: types<{ ms: number }>(),
    },
  },
  context: { elapsed: 0, bets: 0 },
  on: { TICK: ({ context, event }) => ({ context: { elapsed: context.elapsed + event.ms } }) },
  initial: "betting",
  states: {
    betting: {
      // 猶予を過ぎて届いた操作は、締めてから却下する
      on: {
        BET: ({ context }) =>
          context.elapsed >= CLOSES_AT ? { target: "locked" } : { context: { bets: context.bets + 1 } },
        UNDO_CHIP: ({ context }) => {
          if (context.elapsed >= CLOSES_AT) return { target: "locked" };
          return context.bets > 0 ? { context: { bets: context.bets - 1 } } : undefined;
        },
        ALARM: ({ context }) => (context.elapsed >= CLOSES_AT ? { target: "locked" } : undefined),
      },
    },
    locked: {},
  },
});

type Snapshot = SnapshotFrom<typeof deadlineModel>;

const sut: TestSut<Snapshot, Parameters<typeof deadlineModel.transition>[1]> = {
  create: () => {
    const { deps, clock } = testDeps();
    const core = RoomCore.create(deps, {
      code: "0000",
      settings: { initialCoins: 1000, songCount: 5, betSeconds: 15 },
    });
    const member = joinAs(core, "A", "t1");
    for (const action of [
      { kind: "startGame" },
      { kind: "changeArtist", artistId: "artist-b" },
      { kind: "showTitle", songId: "b1" },
      { kind: "betStart" },
    ] as const) {
      core.handle(member, admin(core, action));
    }
    let ops = 0;
    return {
      send: (event) => {
        if (event.type === "BET") {
          core.handle(member, { type: "bet.place", opId: `a:${++ops}`, wordId: "b-love", amount: 10 });
        } else if (event.type === "UNDO_CHIP") {
          const target = core.view().bets.at(-1)?.opId ?? "none";
          core.handle(member, { type: "bet.undo", opId: `a:${++ops}`, target });
        } else if (event.type === "ALARM") {
          core.deadline();
        }
      },
      advance: (ms) => {
        clock.now += ms;
        return [{ type: "TICK", ms }];
      },
      read: () => ({ phase: core.view().phase, bets: core.view().bets.length }),
    };
  },
  projectModel: (snapshot) => ({ phase: snapshot.value, bets: snapshot.context.bets }),
};

const beforeAfter = ({ previousSnapshot, snapshot }: { previousSnapshot?: Snapshot; snapshot: Snapshot }) =>
  previousSnapshot?.matches("betting") ? { before: previousSnapshot, after: snapshot } : undefined;

it.model("締切時刻 + 猶予の前に届いたチップだけが残り、過ぎたら締まる", deadlineModel, {
  seed: 42,
  // beta.5 は保存した失敗を流し直すとき、SUT の advance を呼ばない（時計が進まず、直したあとも落ち続ける）
  failures: false,
  numRuns: 300,
  maxCommands: 40,
  events: {
    BET: { generate: fc.constant({}), weight: 3 },
    UNDO_CHIP: fc.constant({}),
    ALARM: fc.constant({}),
  },
  commands: {
    // 締切時刻と猶予の境目ちょうどにも止まるよう、秒単位の歩みを多めに混ぜる
    advance: {
      generate: fc.oneof(
        { weight: 3, arbitrary: fc.constantFrom(1_000, 3_000, 5_000) },
        { weight: 1, arbitrary: fc.integer({ min: 1, max: 4_000 }) },
      ),
      weight: 2,
    },
  },
  sut,
  temporal: [
    {
      type: "sometimes",
      id: "猶予のうちのチップを受け付けた",
      predicate: (step) => {
        const pair = beforeAfter(step);
        return !!pair && pair.before.context.elapsed >= BET_MS && pair.after.context.bets > pair.before.context.bets;
      },
    },
    {
      type: "sometimes",
      id: "猶予を過ぎたチップで締まった",
      predicate: (step) => step.event?.type === "BET" && !!beforeAfter(step) && step.snapshot.matches("locked"),
    },
    {
      type: "sometimes",
      id: "アラームで締まった",
      predicate: (step) => step.event?.type === "ALARM" && step.snapshot.matches("locked"),
    },
  ],
  reachable: ["#deadline.locked"],
});
