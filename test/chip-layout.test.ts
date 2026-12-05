import fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";
import {
  CARD_BUDGET,
  FACE_RATIO,
  LOOSE_DROP,
  layoutPile,
  SHOWN,
  type PileChip,
  type PileLayout,
} from "../src/client/chip-layout";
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
/** 見せたチップの額。1枚のチップは額面の枚数（SHOWN）の絵で見せるので、絵の1枚目だけを数える。 */
const shown = ({ chips }: PileLayout, team: number) =>
  chips.filter((each) => each.team === team && each.part === 0).reduce((sum, each) => sum + each.denom, 0);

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
    const after = [...before, chip("t2", 10)];
    const a = layoutPile(before, TEAMS);
    const b = layoutPile(after, TEAMS);
    for (const placed of a.chips) expect(b.chips.find((each) => each.key === placed.key)).toEqual(placed);
    expect(b.chips).toHaveLength(SHOWN[100] + SHOWN[500] + SHOWN[10] * 2);
  });

  it("1枚のチップは額面の枚数の絵で見せ、どの絵も元のチップ（data-key）が分かる", () => {
    const placed = chip("t1", 500);
    const { chips, columns } = layoutPile([placed], TEAMS);
    expect(chips).toHaveLength(SHOWN[500]);
    expect(chips.map((each) => [each.unit, each.part, each.level])).toEqual(
      Array.from({ length: SHOWN[500] }, (_, i) => [placed.opId, i, i]),
    );
    // 次のチップが積まれる目印は、いちばん上の絵の上の端
    const top = chips.at(-1)!;
    expect(columns[0]!.top).toBeCloseTo(top.y + top.h, 3);
  });

  it("列が増えても、それまでのチップは同じ列の同じ段に残る", () => {
    const before = many("t1", 10, CARD_BUDGET.levels);
    const after = [...before, chip("t1", 10)];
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

  it("8チームが同じカードに賭けても、山の幅と高さに収まる（文字の上の帯にはみ出さない）", () => {
    fc.assert(
      fc.property(ChipsArb, (list) => {
        const { chips, columns, loose } = layoutPile(withIds(list), TEAMS);
        expect(columns.length).toBeLessThanOrEqual(CARD_BUDGET.columns);
        for (const each of chips) {
          expect(Math.abs(each.x) + each.w / 2).toBeLessThanOrEqual(CARD_BUDGET.width / 2 + 1e-9);
          expect(each.y).toBeGreaterThanOrEqual(0);
          expect(each.y + each.h).toBeLessThanOrEqual(CARD_BUDGET.height + 1e-9);
        }
        for (const each of loose) {
          expect(Math.abs(each.x) + each.w / 2).toBeLessThanOrEqual(CARD_BUDGET.width / 2 + 1e-9);
          expect(each.y).toBeGreaterThanOrEqual(-LOOSE_DROP);
          expect(each.y).toBeLessThanOrEqual(0);
        }
      }),
    );
  });

  it("薄いチップのすぐ下に厚いチップがあっても、詰めた山の高さに収まる", () => {
    // 見つかった反例: t6 の列のいちばん上は 10 だが、その下の 500 がはみ出していた
    const thin = [
      chip("t1", 10),
      chip("t6", 10),
      chip("t8", 10),
      chip("t6", 500),
      chip("t7", 10),
      chip("t5", 10),
      chip("t6", 500, true),
      chip("t6", 10),
    ];
    // 見つかった反例: 置き場所と高さを丸めた分だけはみ出していた
    const rounded = [
      chip("t7", 500, true),
      chip("t8", 10),
      chip("t1", 10),
      chip("t3", 10),
      chip("t7", 500),
      chip("t2", 10),
      chip("t7", 50),
      chip("t6", 10),
      chip("t7", 500),
    ];
    for (const chips of [thin, rounded]) {
      for (const each of layoutPile(chips, TEAMS).chips) {
        expect(each.y + each.h).toBeLessThanOrEqual(CARD_BUDGET.height + 1e-9);
      }
    }
  });

  it("1〜3チームの山はカードの幅の 1/3 ほどの大きさで、カードの横の辺から少しはみ出すだけ", () => {
    for (const teams of [1, 2, 3]) {
      const chips = TEAMS.slice(0, teams).flatMap((teamId) => many(teamId, 100, 2));
      const layout = layoutPile(chips, TEAMS);
      const size = Math.max(...layout.chips.map((each) => each.w)) / CARD_BUDGET.card;
      expect(size).toBeGreaterThanOrEqual(1 / 3);
      expect(size).toBeLessThanOrEqual(2 / 5 + 0.05);
    }
    // 1チームの最初のチップは左下の角に立つ
    const [first] = layoutPile([chip("t1", 10)], TEAMS).chips;
    expect(first!.x).toBeLessThan(-CARD_BUDGET.card / 2 + 0.5);
  });

  it("足もとに散らすものは、チームの賭けが 1000 以上になってから増え、額には数えない", () => {
    const loose = (amount: number, count: number) => layoutPile(many("t1", amount, count), TEAMS).loose.length;
    expect(loose(500, 1)).toBe(0);
    expect(loose(500, 2)).toBeGreaterThan(0);
    expect(loose(500, 10)).toBeGreaterThan(loose(500, 2));
    const same = many("t2", 500, 4);
    expect(layoutPile(same, TEAMS).loose).toEqual(layoutPile(structuredClone(same), TEAMS).loose);
  });

  it("チップの絵、列、散らすものの名前（React の key）は重ならない", () => {
    const unique = ({ chips, columns, loose }: PileLayout) => {
      for (const keys of [chips, columns, loose].map((items) => items.map((each) => each.key))) {
        expect(new Set(keys).size).toBe(keys.length);
      }
    };
    // 5000 のチップ（10枚の絵）が2列にまたがる
    unique(layoutPile(many("t1", 500, 20), TEAMS));
    fc.assert(fc.property(ChipsArb, (list) => unique(layoutPile(withIds(list), TEAMS))));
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
    const units = (layout: PileLayout) =>
      layout.chips.filter((each) => each.team === 0 && each.part === 0).map((each) => each.denom);
    const tens = layoutPile([...many("t1", 10, 20), ...crowd], TEAMS);
    expect(tens.chips.filter((each) => each.team === 0).length).toBeLessThanOrEqual(CARD_BUDGET.levels);
    expect(units(tens)).toEqual([100, 50, 50]);

    const big = layoutPile([...many("t1", 500, 20), ...crowd], TEAMS);
    expect(units(big)).toEqual([5000, 5000]);
  });

  it("4列からは奥の列を先に描く（手前の列が奥の列の上に重なる）", () => {
    const check = (layout: PileLayout) => {
      const { chips, columns } = layout;
      if (columns.length <= 3) return;
      // 奥の列（床より上に置いた列）がすべて、手前の列より先に並ぶ
      const back = columns.map((column) => column.y > 0);
      expect(back.indexOf(false)).toBe(back.lastIndexOf(true) + 1);
      // チップも列の順に並ぶ（列の名前は、その列の最初の絵の名前から作る）
      const firsts = columns.map((column) => chips.findIndex((each) => column.key.endsWith(`:${each.key}`)));
      expect(firsts).toEqual(firsts.toSorted((a, b) => a - b));
    };
    // 2チームが 500 と 100 を1枚ずつ（4列）
    const two = layoutPile([chip("t1", 500), chip("t1", 100), chip("t2", 500), chip("t2", 100)], TEAMS);
    expect(two.columns).toHaveLength(4);
    check(two);
    fc.assert(fc.property(ChipsArb, (list) => check(layoutPile(withIds(list), TEAMS))));
  });

  it("いちばん多く賭けたチームの色の番号。賭けがないか、並んだら -1", () => {
    expect(layoutPile([], TEAMS).lead).toBe(-1);
    expect(layoutPile([chip("t2", 100), chip("t3", 50)], TEAMS).lead).toBe(1);
    expect(layoutPile([chip("t2", 100), chip("t3", 100)], TEAMS).lead).toBe(-1);
    expect(layoutPile([chip("t9", 500)], TEAMS).lead).toBe(-1);
  });

  it("飛んでくるチップの行き先は、山があれば最後の列のいちばん上、なければ最初のチップが立つ列の足もと", () => {
    fc.assert(
      fc.property(ChipsArb, fc.constantFrom(...TEAMS), fc.constantFrom(...CHIPS), (list, teamId, amount) => {
        const chips = withIds(list);
        const { columns, landing } = layoutPile(chips, TEAMS, teamId);
        const last = columns.find((column) => column.teamId === teamId && column.last);
        // 山がなければ、チップを置いたあとの山で、そのチームの列が立つ場所
        const after = layoutPile([...chips, { opId: "new", teamId, amount, pending: true }], TEAMS);
        const column = after.columns.find((each) => each.teamId === teamId)!;
        expect(landing).toEqual(last ? { x: last.x, y: last.top } : { x: column.x, y: column.y });
      }),
    );
    expect(layoutPile([chip("t1", 10)], TEAMS).landing).toBeUndefined();
  });

  it("返事待ちのチップは両替しない", () => {
    const crowd = TEAMS.slice(1).map((teamId) => chip(teamId, 10));
    const pending = Array.from({ length: 10 }, () => chip("t1", 10, true));
    const layout = layoutPile([...pending, ...crowd], TEAMS);
    expect(layout.chips.filter((each) => each.team === 0 && each.denom === 10)).toHaveLength(10);
  });
});
