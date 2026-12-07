/**
 * 締め切りと猶予の順番のプロパティテスト。
 * チップ、取り消し、DO のアラーム、DO の再起動と時間の進みをランダムな順に混ぜ、受け付けた賭けと局面がモデルと合うかを見る。
 * モデルは要件定義書の「締切時刻から猶予の3秒がたつ → 締切。それより遅く届いた賭けは却下」から書いた。
 * 要件の数（猶予の3秒、制限時間の15秒）は実装から読み込まず、ここに書く。
 */
import { assertTestCoverage, propertyTest } from "@xstate/test";
import type { TestSut } from "@xstate/test";
import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";
import { createMachine, types } from "xstate";
import type { SnapshotFrom } from "xstate";
import { restoreRoomCore } from "../../src/server/room/service/room-core";
import type { Settings } from "../../src/shared/rules";
import { bettingRoom, place, undoChip } from "../fixtures";

/** 締切時刻のあとも受け付ける時間（未決事項6）。 */
const GRACE_MS = 3000;
const settings: Settings = { initialCoins: 1000, songCount: 10, betSeconds: 15 };
const BET_MS = settings.betSeconds * 1000;
/** BETスタートからこの時間がたったら締める。ちょうどの時刻は締める側に入れた（設計。契約は「<=」）。 */
const CLOSES_AT = BET_MS + GRACE_MS;

const none = types<{}>();

const deadlineModel = createMachine({
  id: "deadline",
  schemas: {
    context: types<{ elapsed: number; bets: number }>(),
    meta: types<{ requirements?: string | string[] }>(),
    events: {
      BET: none,
      UNDO_CHIP: none,
      /** DO のアラーム。いつ届くかは決まっていない（休止していれば遅れる）。 */
      ALARM: none,
      /** DO が再起動して、保存したルームを戻す。 */
      RESTORE: none,
      /** SUT の時計が進んだ。`advance` コマンドから届く。 */
      TICK: types<{ ms: number }>(),
    },
  },
  context: { elapsed: 0, bets: 0 },
  on: { TICK: ({ context, event }) => ({ context: { elapsed: context.elapsed + event.ms } }) },
  initial: "betting",
  states: {
    betting: {
      meta: { requirements: ["F10"] },
      // 猶予を過ぎて届いた操作は、締めてから却下する（例外10）。猶予のうちなら受け付ける（例外12）
      on: {
        BET: {
          to: ({ context }) => {
            if (context.elapsed >= CLOSES_AT) return { target: "locked" };
            return { context: { bets: context.bets + 1 } };
          },
          meta: { requirements: ["例外10", "例外12"] },
        },
        UNDO_CHIP: {
          to: ({ context }) => {
            if (context.elapsed >= CLOSES_AT) return { target: "locked" };
            if (context.bets === 0) return;
            return { context: { bets: context.bets - 1 } };
          },
          meta: { requirements: ["F22", "例外10"] },
        },
        ALARM: {
          to: ({ context }) => {
            if (context.elapsed < CLOSES_AT) return;
            return { target: "locked" };
          },
          meta: { requirements: ["F10"] },
        },
        // 締切時刻を過ぎてから起きたら、すぐ締める（例外7）
        RESTORE: {
          to: ({ context }) => {
            if (context.elapsed >= CLOSES_AT) return { target: "locked" };
            return { context: {} };
          },
          meta: { requirements: ["例外7"] },
        },
      },
    },
    locked: { meta: { requirements: ["F10"] } },
  },
});

type Snapshot = SnapshotFrom<typeof deadlineModel>;

const sut: TestSut<Snapshot, Parameters<typeof deadlineModel.transition>[1]> = {
  create: () => {
    const room = bettingRoom(settings, "artist-b", "b1");
    let ops = 0;
    return {
      send: (event) => {
        if (event.type === "BET") {
          ops += 1;
          room.core.handle(room.alice, place(`a:${ops}`, "b-love", 10));
        } else if (event.type === "UNDO_CHIP") {
          ops += 1;
          room.core.handle(room.alice, undoChip(`a:${ops}`, room.core.view().bets.at(-1)?.opId ?? "none"));
        } else if (event.type === "ALARM") {
          room.core.deadline();
        } else if (event.type === "RESTORE") {
          room.core = restoreRoomCore(room.deps, JSON.parse(JSON.stringify(room.core.save())))!;
        }
      },
      advance: (ms) => {
        room.clock.now += ms;
        return [{ type: "TICK", ms }];
      },
      read: () => ({ phase: room.core.view().phase, bets: room.core.view().bets.length }),
    };
  },
  projectModel: (snapshot) => ({ phase: snapshot.value, bets: snapshot.context.bets }),
};

const beforeAfter = ({ previousSnapshot, snapshot }: { previousSnapshot?: Snapshot; snapshot: Snapshot }) =>
  previousSnapshot?.matches("betting") ? { before: previousSnapshot, after: snapshot } : undefined;
const closedBy =
  (type: "BET" | "ALARM" | "RESTORE") =>
  (step: { event?: { type: string }; previousSnapshot?: Snapshot; snapshot: Snapshot }) =>
    step.event?.type === type && beforeAfter(step) !== undefined && step.snapshot.matches("locked");

const temporal = [
  {
    type: "sometimes" as const,
    id: "例外12: 猶予のうちのチップを受け付けた",
    predicate: (step: { previousSnapshot?: Snapshot; snapshot: Snapshot }) => {
      const pair = beforeAfter(step);
      return (
        pair !== undefined &&
        pair.before.context.elapsed >= BET_MS &&
        pair.after.context.bets > pair.before.context.bets
      );
    },
  },
  { type: "sometimes" as const, id: "例外10: 猶予を過ぎたチップで締まった", predicate: closedBy("BET") },
  { type: "sometimes" as const, id: "F10: アラームで締まった", predicate: closedBy("ALARM") },
  { type: "sometimes" as const, id: "例外7: 締切のあとに起きて締まった", predicate: closedBy("RESTORE") },
];

describe("締切と猶予（モデル）", () => {
  it("締切時刻 + 猶予の前に届いたチップだけが残り、過ぎたら締まる", async () => {
    // Arrange: モデル（deadlineModel）、SUT（sut。本物の RoomCore と偽の時計）、時相の性質（temporal）はこのファイルの上で用意した

    // Act: ランダムな操作の列を流し、1手ごとにモデルと SUT の見えるものを突き合わせる（合わなければここで失敗する）
    const { coverage } = await propertyTest(deadlineModel, {
      seed: 42,
      failures: true,
      // 全部の遷移と要件を通り、300回は回すまで続ける（順番の組み合わせを広く見る）
      until: { transitions: 1, requirements: 1, unknown: "fail", runs: 300 },
      maxRuns: 400,
      maxCommands: 40,
      events: {
        BET: { generate: fc.constant({}), weight: 3 },
        UNDO_CHIP: fc.constant({}),
        ALARM: fc.constant({}),
        RESTORE: fc.constant({}),
      },
      commands: {
        // 締切時刻と猶予の境目ちょうどにも止まるよう、秒単位の歩みを多めに混ぜる
        advance: {
          generate: fc.oneof(
            { weight: 3, arbitrary: fc.constantFrom(1000, 3000, 5000) },
            { weight: 1, arbitrary: fc.integer({ min: 1, max: 4000 }) },
          ),
          weight: 2,
        },
      },
      sut,
      temporal,
      reachable: ["#deadline.locked"],
    });

    // Assert: 全部の遷移と要件を通り、時相の性質がどれも一度は成り立った
    assertTestCoverage(coverage, {
      transitions: 1,
      transitionTargets: 1,
      requirements: 1,
      unknown: "fail",
      sutComparisons: 1,
    });

    expect(coverage.temporal.satisfied).toEqual(expect.arrayContaining(temporal.map((t) => t.id)));
  }, 60_000);
});
