import fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";
import { CARD_BUDGET, FACE_RATIO, layoutPile, type PileChip, type PileLayout } from "../src/client/chip-layout";
import { CHIPS } from "../src/shared/rules";

const TEAMS = ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"];
let serial = 0;
const chip = (teamId: string, amount: number, pending = false): PileChip => ({
  opId: `op${++serial}`,
  teamId,
  amount,
  pending,
});
const many = (teamId: string, amount: number, count: number) =>
  Array.from({ length: count }, () => chip(teamId, amount));

/** 見た目の量。描いたチップの体積（直径² × 縁の厚み）の合計。 */
const mass = ({ chips }: PileLayout) => chips.reduce((sum, { w, h }) => sum + w ** 2 * (h - w * FACE_RATIO), 0);
/** 列の数 × いちばん高い列。 */
const bulk = ({ columns }: PileLayout) => columns.length * Math.max(0, ...columns.map((column) => column.top));
const shown = ({ chips }: PileLayout, team: number) =>
  chips.filter((each) => each.team === team).reduce((sum, each) => sum + each.denom, 0);

const ChipsArb = fc.array(
  fc.record({
    teamId: fc.constantFrom(...TEAMS),
    amount: fc.constantFrom(...CHIPS),
    pending: fc.boolean(),
  }),
  { maxLength: 160 },
);
const withIds = (list: { teamId: string; amount: number; pending: boolean }[]) =>
  list.map((each, i) => ({ ...each, opId: `p${i}` }));

describe("layoutPile", () => {
  it("同じ入力なら同じ置き方になる", () => {
    const chips = [chip("t1", 100), chip("t2", 500), chip("t1", 10), ...many("t3", 50, 9)];
    expect(layoutPile(chips, TEAMS)).toEqual(layoutPile(structuredClone(chips), [...TEAMS]));
  });

  it("置き足しても、前のチップは動かない", () => {
    const before = [chip("t1", 100), chip("t2", 500), chip("t1", 10)];
    const after = [...before, chip("t2", 50)];
    const a = layoutPile(before, TEAMS);
    const b = layoutPile(after, TEAMS);
    for (const placed of a.chips) expect(b.chips.find((each) => each.key === placed.key)).toEqual(placed);
    expect(b.chips).toHaveLength(4);
  });

  it("列が増えても、それまでのチップは同じ列の同じ段に残る", () => {
    const before = many("t1", 100, 8);
    const after = [...before, chip("t1", 100)];
    const a = layoutPile(before, TEAMS);
    const b = layoutPile(after, TEAMS);
    expect(a.columns).toHaveLength(1);
    expect(b.columns).toHaveLength(2);
    for (const placed of a.chips) {
      const moved = b.chips.find((each) => each.key === placed.key)!;
      expect(moved.level).toBe(placed.level);
      expect(moved.rotation).toBe(placed.rotation);
    }
  });

  it("8チームが同じカードに賭けても、カードの幅と高さに収まる", () => {
    fc.assert(
      fc.property(ChipsArb, (list) => {
        const { chips, columns } = layoutPile(withIds(list), TEAMS);
        expect(columns.length).toBeLessThanOrEqual(CARD_BUDGET.columns);
        for (const each of chips) {
          expect(Math.abs(each.x) + each.w / 2).toBeLessThanOrEqual(CARD_BUDGET.width / 2 + 1e-9);
          expect(each.y).toBeGreaterThanOrEqual(0);
          expect(each.y + each.h).toBeLessThanOrEqual(CARD_BUDGET.height + 1e-9);
        }
      }),
    );
  });

  it("チームごとに、見せたチップの額の合計は賭けた額と同じ。返事待ちのチップはそのまま見せる", () => {
    fc.assert(
      fc.property(ChipsArb, (list) => {
        const chips = withIds(list);
        const layout = layoutPile(chips, TEAMS);
        TEAMS.forEach((teamId, team) => {
          const stake = chips.filter((each) => each.teamId === teamId).reduce((sum, each) => sum + each.amount, 0);
          expect(shown(layout, team)).toBe(stake);
        });
        expect(layout.total).toBe(chips.reduce((sum, each) => sum + each.amount, 0));
        for (const each of chips.filter((each) => each.pending)) {
          expect(layout.chips.find((placed) => placed.key === each.opId)).toMatchObject({
            pending: true,
            denom: each.amount,
          });
        }
      }),
    );
  });

  it("10、100、500、1000、5000 の順に、見た目の量がはっきり増える", () => {
    const ladder = [[chip("t1", 10)], [chip("t1", 100)], [chip("t1", 500)], many("t1", 500, 2), many("t1", 500, 10)];
    const layouts = ladder.map((chips) => layoutPile(chips, TEAMS));
    for (let i = 1; i < layouts.length; i++) {
      expect(mass(layouts[i]!)).toBeGreaterThan(mass(layouts[i - 1]!));
      expect(bulk(layouts[i]!)).toBeGreaterThan(bulk(layouts[i - 1]!));
    }
    // 1000 を 100 で積んでも、500 1枚より多く見える
    expect(mass(layoutPile(many("t1", 100, 10), TEAMS))).toBeGreaterThan(mass(layouts[2]!));
  });

  it("持ち分を超えたら古い小さいチップから両替し、大きい額は金のチップで見せる", () => {
    const crowd = TEAMS.slice(1).map((teamId) => chip(teamId, 10));
    const tens = layoutPile([...many("t1", 10, 20), ...crowd], TEAMS);
    const mine = tens.chips.filter((each) => each.team === 0);
    expect(mine.length).toBeLessThanOrEqual(CARD_BUDGET.levels);
    expect(mine.map((each) => each.denom)).toEqual([50, 50, 50, 10, 10, 10, 10, 10]);

    const big = layoutPile([...many("t1", 500, 20), ...crowd], TEAMS);
    expect(big.chips.filter((each) => each.team === 0).map((each) => each.denom)).toEqual([
      5000, 1000, 1000, 1000, 500, 500, 500, 500,
    ]);
  });

  it("返事待ちのチップは両替しない", () => {
    const crowd = TEAMS.slice(1).map((teamId) => chip(teamId, 10));
    const pending = Array.from({ length: 10 }, () => chip("t1", 10, true));
    const layout = layoutPile([...pending, ...crowd], TEAMS);
    expect(layout.chips.filter((each) => each.team === 0 && each.denom === 10)).toHaveLength(10);
  });
});
