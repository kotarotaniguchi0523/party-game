import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";
import {
  CARD_BUDGET,
  CHIP_SHAPE,
  chipHeight,
  FACE_RATIO,
  layoutPile,
  LOOSE_DROP,
  noise,
  SHOWN,
} from "../src/client/chip-layout";
import type { PileChip, PileLayout } from "../src/client/chip-layout";
import { CHIPS } from "../src/shared/rules";

const TEAMS = ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"];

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
/** 操作番号を振る。`prefix` を変えれば、別に作った並びと番号が重ならない。 */
const withIds = (list: { teamId: string; amount: number; pending: boolean }[], prefix = "p"): PileChip[] =>
  list.map((each, i) => ({ ...each, opId: `${prefix}${i}` }));

/** 「チーム 額 [待ち]」の並び（性質テストの入力の形）。 */
const parse = (...list: string[]) =>
  list.map((each) => {
    const [teamId = "", amount, pending] = each.split(" ");
    return { teamId, amount: Number(amount), pending: pending === "待ち" };
  });
/** 「チーム 額 [待ち]」の並びから、操作番号を振ったチップの並びを作る。 */
const pile = (...list: string[]) => withIds(parse(...list));
/** 同じチームの同じ額のチップを `count` 枚。 */
const many = (teamId: string, amount: number, count: number, pending = false): PileChip[] =>
  Array.from({ length: count }, (_, i) => ({ opId: `${teamId}-${amount}-${i}`, teamId, amount, pending }));
/** 8チームのうち t2〜t8 が 10 を1枚ずつ（カードが混んで、t1 の持ち分が減る）。 */
const crowd = () => withIds(parse(...TEAMS.slice(1).map((teamId) => `${teamId} 10`)), "crowd");

describe("layoutPile", () => {
  it("同じ入力なら同じ置き方になる", () => {
    // Arrange
    const chips = [...pile("t1 100", "t2 500", "t1 10"), ...many("t3", 50, 9)];

    // Act
    const [first, second] = [layoutPile(chips, TEAMS), layoutPile(structuredClone(chips), [...TEAMS])];

    // Assert
    expect(first).toEqual(second);
  });

  it("置き足しても、前のチップは動かない", () => {
    // Arrange
    const before = pile("t1 100", "t2 500", "t1 10");
    const placed = layoutPile(before, TEAMS).chips;

    // Act
    const after = layoutPile([...before, ...withIds(parse("t2 10"), "new")], TEAMS);

    // Assert
    expect(placed.map((each) => after.chips.find((moved) => moved.key === each.key))).toEqual(placed);
    expect(after.chips).toHaveLength(SHOWN[100] + SHOWN[500] + SHOWN[10] * 2);
  });

  it("1枚のチップは額面の枚数の絵で見せ、どの絵も元のチップ（data-key）が分かる。次の目印はいちばん上の絵の上の端", () => {
    // Arrange
    const [placed] = pile("t1 500");

    // Act
    const { chips, columns } = layoutPile([placed!], TEAMS);

    // Assert
    expect(chips.map((each) => [each.unit, each.part, each.level])).toEqual(
      Array.from({ length: SHOWN[500] }, (_, i) => [placed!.opId, i, i]),
    );

    const top = chips.at(-1)!;

    expect(columns[0]!.top).toBeCloseTo(top.y + top.h, 3);
  });

  it("列が増えても、それまでのチップは同じ列の同じ段に残る", () => {
    // Arrange
    const before = many("t1", 10, CARD_BUDGET.levels);
    const placed = layoutPile(before, TEAMS);

    // Act
    const after = layoutPile([...before, ...withIds(parse("t1 10"), "new")], TEAMS);

    // Assert
    expect([placed.columns.length, after.columns.length]).toEqual([1, 2]);

    const keep = ({ key, level, rotation }: PileLayout["chips"][number]) => ({ key, level, rotation });

    expect(placed.chips.map((each) => keep(after.chips.find((moved) => moved.key === each.key)!))).toEqual(
      placed.chips.map((each) => keep(each)),
    );
  });

  it("8チームが同じカードに賭けても、山の幅と高さに収まる（文字の上の帯にはみ出さない）", () => {
    fc.assert(
      // Arrange: fast-check がチップの並びを作る
      fc.property(ChipsArb, (list) => {
        // Act
        const { chips, columns, loose } = layoutPile(withIds(list), TEAMS);

        // Assert
        expect(columns.length).toBeLessThanOrEqual(CARD_BUDGET.columns);

        const outside = (each: { x: number; w: number }) =>
          Math.abs(each.x) + each.w / 2 > CARD_BUDGET.width / 2 + 1e-9;

        expect(
          chips.filter((each) => outside(each) || each.y < 0 || each.y + each.h > CARD_BUDGET.height + 1e-9),
        ).toEqual([]);
        expect(loose.filter((each) => outside(each) || each.y < -LOOSE_DROP || each.y > 0)).toEqual([]);
      }),
      {
        examples: [
          // 見つかった反例: t6 の列のいちばん上は 10 だが、その下の 500 がはみ出していた
          [parse("t1 10", "t6 10", "t8 10", "t6 500", "t7 10", "t5 10", "t6 500 待ち", "t6 10")],
          // 見つかった反例: 置き場所と高さを丸めた分だけはみ出していた
          [parse("t7 500 待ち", "t8 10", "t1 10", "t3 10", "t7 500", "t2 10", "t7 50", "t6 10", "t7 500")],
        ],
      },
    );
  });

  it.for([1, 2, 3])("%i チームの山はカードの幅の 1/3 ほどの大きさで、カードの横の辺から少しはみ出すだけ", (teams) => {
    // Arrange
    const chips = TEAMS.slice(0, teams).flatMap((teamId) => many(teamId, 100, 2));

    // Act
    const layout = layoutPile(chips, TEAMS);

    // Assert
    const size = Math.max(...layout.chips.map((each) => each.w)) / CARD_BUDGET.card;

    expect(size).toBeGreaterThanOrEqual(1 / 3);
    expect(size).toBeLessThanOrEqual(2 / 5 + 0.05);
  });

  it("1チームの最初のチップは左下の角に立つ", () => {
    // Act
    const [first] = layoutPile(pile("t1 10"), TEAMS).chips;

    // Assert
    expect(first!.x).toBeLessThan(-CARD_BUDGET.card / 2 + 0.5);
  });

  it.for([
    { name: "500 が1枚（1000 未満）", count: 1, some: false },
    { name: "500 が2枚（1000）", count: 2, some: true },
  ])("足もとに散らすものは、チームの賭けが 1000 以上になってから出す: $name", ({ count, some }) => {
    // Act
    const { loose } = layoutPile(many("t1", 500, count), TEAMS);

    // Assert
    expect(loose.length > 0).toBe(some);
  });

  it("足もとに散らすものは、賭けが増えるほど増える", () => {
    // Act
    const [fewer, more] = [layoutPile(many("t1", 500, 2), TEAMS), layoutPile(many("t1", 500, 10), TEAMS)];

    // Assert
    expect(more.loose.length).toBeGreaterThan(fewer.loose.length);
  });

  it("足もとに散らすものは、同じ入力なら同じ置き方になる", () => {
    // Arrange
    const same = many("t2", 500, 4);

    // Act
    const [first, second] = [layoutPile(same, TEAMS), layoutPile(structuredClone(same), TEAMS)];

    // Assert
    expect(first.loose).toEqual(second.loose);
  });

  /** チップの絵、列、散らすものの名前（React の key）のうち、重なったもの。 */
  const duplicates = ({ chips, columns, loose }: PileLayout) =>
    [chips, columns, loose].flatMap((items) => {
      const keys = items.map((each) => each.key);
      return keys.filter((key, i) => keys.indexOf(key) !== i);
    });

  it("5000 のチップ（10枚の絵）が2列にまたがっても、名前（React の key）は重ならない", () => {
    // Act
    const layout = layoutPile(many("t1", 500, 20), TEAMS);

    // Assert
    expect(duplicates(layout)).toEqual([]);
  });

  it("どの並びでも、チップの絵、列、散らすものの名前（React の key）は重ならない", () => {
    fc.assert(
      // Arrange: fast-check がチップの並びを作る
      fc.property(ChipsArb, (list) => {
        // Act
        const layout = layoutPile(withIds(list), TEAMS);

        // Assert
        expect(duplicates(layout)).toEqual([]);
      }),
    );
  });

  it("チームごとに、見せたチップの額の合計は賭けた額と同じ。返事待ちのチップはそのまま見せる", () => {
    fc.assert(
      // Arrange: fast-check がチップの並びを作る
      fc.property(ChipsArb, (list) => {
        const chips = withIds(list);

        // Act
        const layout = layoutPile(chips, TEAMS);

        // Assert
        const stakes = TEAMS.map((teamId) =>
          chips.filter((each) => each.teamId === teamId).reduce((sum, each) => sum + each.amount, 0),
        );

        expect(TEAMS.map((_, team) => shown(layout, team))).toEqual(stakes);
        expect(layout.total).toBe(chips.reduce((sum, each) => sum + each.amount, 0));

        const pending = chips.filter((item) => item.pending);

        expect(pending.map((each) => layout.chips.find((placed) => placed.key === each.opId))).toEqual(
          pending.map((each) => expect.objectContaining({ pending: true, denom: each.amount })),
        );
      }),
    );
  });

  it("10、100、500、1000、5000 の順に、見た目の量がはっきり増える", () => {
    // Arrange
    const ladder = [pile("t1 10"), pile("t1 100"), pile("t1 500"), many("t1", 500, 2), many("t1", 500, 10)];

    // Act
    const layouts = ladder.map((chips) => layoutPile(chips, TEAMS));

    // Assert
    const growing = (values: number[]) => values.slice(1).every((value, i) => value > values[i]!);

    expect(growing(layouts.map((each) => mass(each)))).toBe(true);
    expect(growing(layouts.map((each) => bulk(each)))).toBe(true);
  });

  it("1000 を 100 で積んでも、500 1枚より多く見える", () => {
    // Act
    const [hundreds, single] = [layoutPile(many("t1", 100, 10), TEAMS), layoutPile(pile("t1 500"), TEAMS)];

    // Assert
    expect(mass(hundreds)).toBeGreaterThan(mass(single));
  });

  /** t1 が見せたチップの額面（絵の1枚目だけ）。 */
  const units = (layout: PileLayout) =>
    layout.chips.filter((each) => each.team === 0 && each.part === 0).map((each) => each.denom);

  it("持ち分を超えたら古い小さいチップから両替する", () => {
    // Act
    const tens = layoutPile([...many("t1", 10, 20), ...crowd()], TEAMS);

    // Assert
    expect(tens.chips.filter((each) => each.team === 0).length).toBeLessThanOrEqual(CARD_BUDGET.levels);
    expect(units(tens)).toEqual([100, 50, 50]);
  });

  it("持ち分を超えた大きい額は、金のチップで見せる", () => {
    // Act
    const big = layoutPile([...many("t1", 500, 20), ...crowd()], TEAMS);

    // Assert
    expect(units(big)).toEqual([5000, 5000]);
  });

  it("返事待ちのチップは両替しない", () => {
    // Act
    const layout = layoutPile([...many("t1", 10, 10, true), ...crowd()], TEAMS);

    // Assert
    expect(layout.chips.filter((each) => each.team === 0 && each.denom === 10)).toHaveLength(10);
  });

  /** 4列からは、奥の列（床より上に置いた列）がすべて手前の列より先に並び、チップも列の順に並ぶか。 */
  function drawOrder({ chips, columns }: PileLayout) {
    const back = columns.map((column) => column.y > 0);
    // 列の名前は、その列の最初の絵の名前から作る
    const firsts = columns.map((column) => chips.findIndex((each) => column.key.endsWith(`:${each.key}`)));
    return {
      backFirst: back.indexOf(false) === back.lastIndexOf(true) + 1,
      chipsInColumnOrder: firsts.every((first, i) => i === 0 || first >= firsts[i - 1]!),
    };
  }

  it("2チームが 500 と 100 を1枚ずつ置くと4列になり、奥の列を先に描く（手前の列が奥の列の上に重なる）", () => {
    // Act
    const layout = layoutPile(pile("t1 500", "t1 100", "t2 500", "t2 100"), TEAMS);

    // Assert
    expect(layout.columns).toHaveLength(4);
    expect(drawOrder(layout)).toEqual({ backFirst: true, chipsInColumnOrder: true });
  });

  it("どの並びでも、4列からは奥の列を先に描く", () => {
    fc.assert(
      // Arrange: fast-check がチップの並びを作る（4列に満たないものは見ない）
      fc.property(ChipsArb, (list) => {
        // Act
        const layout = layoutPile(withIds(list), TEAMS);

        // Assert
        fc.pre(layout.columns.length > 3);

        expect(drawOrder(layout)).toEqual({ backFirst: true, chipsInColumnOrder: true });
      }),
    );
  });

  it.for([
    { name: "賭けがない", chips: [] as string[], lead: -1 },
    { name: "t2 がいちばん多い", chips: ["t2 100", "t3 50"], lead: 1 },
    { name: "並んだ", chips: ["t2 100", "t3 100"], lead: -1 },
    { name: "部屋にないチーム", chips: ["t9 500"], lead: -1 },
  ])("いちばん多く賭けたチームの色の番号。賭けがないか、並んだら -1: $name", ({ chips, lead }) => {
    // Act
    const layout = layoutPile(pile(...chips), TEAMS);

    // Assert
    expect(layout.lead).toBe(lead);
  });

  it("飛んでくるチップの行き先は、山があれば最後の列のいちばん上、なければ最初のチップが立つ列の足もと", () => {
    fc.assert(
      // Arrange: fast-check がチップの並びと、飛んでくるチップを作る
      fc.property(ChipsArb, fc.constantFrom(...TEAMS), fc.constantFrom(...CHIPS), (list, teamId, amount) => {
        const chips = withIds(list);

        // Act
        const { columns, landing } = layoutPile(chips, TEAMS, teamId);

        // Assert
        const last = columns.find((column) => column.teamId === teamId && column.last);
        // 山がなければ、チップを置いたあとの山で、そのチームの列が立つ場所
        const after = layoutPile([...chips, { opId: "new", teamId, amount, pending: true }], TEAMS);
        const column = after.columns.find((each) => each.teamId === teamId)!;

        expect(landing).toEqual(last ? { x: last.x, y: last.top } : { x: column.x, y: column.y });
      }),
    );
  });

  /** 先頭から `n` チームが、`amount` のチップを `count` 枚ずつ置いた山。 */
  const eachTeam = (n: number, amount: number, count = 1) =>
    layoutPile(
      TEAMS.slice(0, n).flatMap((teamId) => many(teamId, amount, count)),
      TEAMS.slice(0, n),
    );

  it.for([2, 3, 5, 8])("いちばん左の列といちばん右の列は、カードの真ん中から同じだけ離れる: %i チーム", (n) => {
    // Act
    const xs = eachTeam(n, 10).columns.map((column) => column.x);

    // Assert
    expect(Math.min(...xs)).toBeCloseTo(-Math.max(...xs), 3);
  });

  it("8列のチップは、1列のときより小さく、絵の縦横の比は変わらない", () => {
    // Act
    const [one, eight] = [eachTeam(1, 100).chips[0]!, eachTeam(8, 100).chips[0]!];

    // Assert
    expect(eight.w).toBeLessThan(one.w);
    expect(eight.h / eight.w).toBeCloseTo(one.h / one.w, 2);
  });

  it.for([1, 8])(
    "1段ごとに上がる高さ（縁の厚み）と直径の比は、列の数で変わらず CHIP_SHAPE の比になる: %i チーム",
    (n) => {
      // Act: 10 のチップを3枚ずつ。どの列も詰めずに収まる
      const [first, second] = eachTeam(n, 10, 3).chips.filter((each) => each.team === 0);

      // Assert
      expect((second!.y - first!.y) / first!.w).toBeCloseTo(CHIP_SHAPE[10].edge / CHIP_SHAPE[10].size, 2);
    },
  );

  it("2000 賭けたチームには、寝かせたチップと金貨を同じ数だけ散らす", () => {
    // Act
    const { loose } = layoutPile(many("t1", 500, 4), ["t1"]);

    // Assert
    const kinds = loose.map((item) => item.kind);

    expect(kinds.filter((kind) => kind === "chip")).toHaveLength(2);
    expect(kinds.filter((kind) => kind === "coin")).toHaveLength(2);
  });

  it("散らすものは、ほかのチームの最初の列より、自分のチームの最初の列の近くに置く", () => {
    // Arrange: 2チームが 2000 ずつ賭け、それぞれ3列に広がる
    const teams = ["t1", "t2"];

    // Act
    const { columns, loose } = layoutPile([...many("t1", 500, 4), ...many("t2", 500, 4)], teams);

    // Assert
    const homes = teams.map((teamId) => columns.find((column) => column.teamId === teamId)!.x);
    const nearest = loose.map((item) => (Math.abs(item.x - homes[0]!) < Math.abs(item.x - homes[1]!) ? 0 : 1));

    expect(loose.length).toBeGreaterThan(0);
    expect(nearest).toEqual(loose.map((item) => item.team));
  });

  it("飛んでくるチップのチームを渡さなければ、行き先はない", () => {
    // Act
    const { landing } = layoutPile(pile("t1 10"), TEAMS);

    // Assert
    expect(landing).toBeUndefined();
  });
});

/** 列の大きさ（5000 のチップの直径 × 縮め方）から、縮め方を読む。 */
const scaleOf = (layout: PileLayout) => layout.columns[0]!.w / CHIP_SHAPE[5000].size;
/** 1チームが 500 を10枚（両替して 5000 の金のチップになり、2列に分かれる）。チームの名前で揺らぎが変わる。 */
const towers = (count: number) =>
  Array.from({ length: count }, (_, index) => {
    const teamId = `w${index}`;
    return { teamId, layout: layoutPile(many(teamId, 500, 10), [teamId]) };
  });
/** 値が [low, high] に収まり、両端の `margin` の近くまで届く。 */
function expectFills(values: number[], low: number, high: number, margin: number) {
  expect(Math.min(...values)).toBeGreaterThanOrEqual(low - 1e-9);
  expect(Math.max(...values)).toBeLessThanOrEqual(high + 1e-9);
  expect(Math.min(...values)).toBeLessThan(low + margin);
  expect(Math.max(...values)).toBeGreaterThan(high - margin);
}

describe("揺らぎ（noise）", () => {
  it.for([
    ["", 0x81_1c_9d_c5],
    ["a", 0xe4_0c_29_2c],
    ["foobar", 0xbf_9c_f9_68],
  ] as const)("%j の FNV-1a（32 ビット）の下と上の 16 ビットを 0〜1 にする", ([text, hash]) => {
    // Act
    const values = noise(text);

    // Assert
    expect(values).toEqual([(hash % 0x1_00_00) / 0xff_ff, Math.floor(hash / 0x1_00_00) / 0xff_ff]);
  });
});

describe("チップの山の揺らぎと散らすもの（layoutPile の説明 4〜6）", () => {
  it("どの揺らぎでも、列とチップは並べてよい幅（カードの幅と左右のはみ出し）に収まり、端まで使う", () => {
    // Act
    const reach = towers(2000).flatMap(({ layout }) => layout.chips.map((chip) => Math.abs(chip.x) + chip.w / 2));

    // Assert
    expect(Math.max(...reach)).toBeLessThanOrEqual(CARD_BUDGET.width / 2);
    expect(Math.max(...reach)).toBeGreaterThan(CARD_BUDGET.width / 2 - 0.005);
  });

  it("チップは列の位置から横に ±0.05、傾きは ±5 度まで揺らし、その幅を使い切る", () => {
    // Act: 1チームが 10 を8枚ずつ（1列）。チームの名前を変えて揺らぎを変える
    const layouts = Array.from({ length: 200 }, (_, index) => layoutPile(many(`j${index}`, 10, 8), [`j${index}`]));
    const offsets = layouts.flatMap((layout) => layout.chips.map((chip) => chip.x - layout.columns[0]!.x));
    const tilts = layouts.flatMap((layout) => layout.chips.map((chip) => chip.rotation));

    // Assert
    expectFills(offsets, -0.05 - 0.001, 0.05 + 0.001, 0.005);
    expectFills(tilts, -5, 5, 0.3);
  });

  it("列が増えてチップを縮めても、揺らぎの幅はチップと同じ割合で縮む", () => {
    // Act: 8チームが 10 を1枚ずつ（8列、0.6 倍）
    const layouts = Array.from({ length: 100 }, (_, index) =>
      layoutPile(
        TEAMS.map((teamId) => ({ opId: `z${index}-${teamId}`, teamId, amount: 10, pending: false })),
        TEAMS,
      ),
    );
    const offsets = layouts.flatMap((layout) =>
      layout.chips.map(
        (chip) => (chip.x - layout.columns.find((column) => column.team === chip.team)!.x) / scaleOf(layout),
      ),
    );

    // Assert
    expectFills(offsets, -0.05 - 0.003, 0.05 + 0.003, 0.01);
  });

  it.for([4, 8])("%i 列の奥の列は、床からチップと同じ割合で縮めた高さ（0.3 × 縮め方）に立てる", (n) => {
    // Act
    const layout = layoutPile(
      TEAMS.slice(0, n).map((teamId) => ({ opId: `d-${teamId}`, teamId, amount: 10, pending: false })),
      TEAMS,
    );

    // Assert
    const back = layout.columns.filter((_, i) => i < n / 2);

    expect(back.map((column) => column.y / scaleOf(layout))).toEqual(back.map(() => expect.closeTo(0.3, 2)));
    expect(layout.columns.slice(n / 2).map((column) => column.y)).toEqual(back.map(() => 0));
  });

  it("列のいちばん上の端（次のチップの目印）は、列のいちばん上の絵の上の端。詰めて積んだ列でも同じ", () => {
    // Act: 1チームが 500 を40枚（両替して金のチップが3列に詰まる）と、ほかの並び
    const layouts = [layoutPile(many("t1", 500, 40), ["t1"]), layoutPile(many("t1", 100, 30), ["t1"])];
    const gaps = layouts.flatMap(({ chips, columns }) =>
      columns.map((column) => {
        const own = chips.filter(
          (chip) =>
            chip.team === column.team &&
            Math.abs(chip.x - column.x) ===
              Math.min(...columns.filter((each) => each.team === column.team).map((each) => Math.abs(chip.x - each.x))),
        );
        return column.top - Math.max(...own.map((chip) => chip.y + chip.h));
      }),
    );

    // Assert
    expect(gaps.every((gap) => Math.abs(gap) <= 0.002)).toBe(true);
  });

  describe("足もとに散らすもの", () => {
    it("寝かせたチップは 100 のチップの大きさ、金貨はその 0.9 倍。どちらも山と同じ割合で縮める", () => {
      // Act: 4チームが 1000 ずつ（8列、0.6 倍）
      const layout = layoutPile(
        TEAMS.slice(0, 4).flatMap((teamId) => many(teamId, 500, 2)),
        TEAMS,
      );
      const scale = scaleOf(layout);

      // Assert
      const chips = layout.loose.flatMap((item) => (item.kind === "chip" ? [item] : []));
      const coins = layout.loose.filter((item) => item.kind === "coin");

      expect(scale).toBeCloseTo(0.6, 2);
      expect(chips.map((item) => [item.w, item.h])).toEqual(
        chips.map(() => [expect.closeTo(CHIP_SHAPE[100].size * scale, 2), expect.closeTo(chipHeight(100, scale), 2)]),
      );
      expect(coins.map((item) => item.w)).toEqual(coins.map(() => expect.closeTo(0.9 * scale, 2)));
      expect(chips).toHaveLength(4);
      expect(coins).toHaveLength(4);
    });

    it.for([
      [2000, 4],
      [5000, 6],
    ] as const)("%i 賭けたチームの %i つは、列の左右の両方に2つ以上ずつ散らす（片側に寄せない）", ([stake, count]) => {
      // Act
      const sides = Array.from({ length: 50 }, (_, index) => {
        const teamId = `s${index}`;
        const { columns, loose } = layoutPile(many(teamId, 500, stake / 500), [teamId]);
        const home = columns[0]!.x;
        return [
          loose.filter((item) => item.x > home).length,
          loose.filter((item) => item.x < home).length,
          loose.length,
        ];
      });

      // Assert
      expect(sides.every(([right, left, total]) => total === count && right! >= 2 && left! >= 2)).toBe(true);
    });

    it("散らすものは、列から 0.35〜0.65 離して置き、カードの端からはみ出す分だけ端に沿わせる", () => {
      // Act
      const items = towers(300).flatMap(({ layout }) => {
        const home = layout.columns[0]!.x;
        return layout.loose.map((item) => ({ item, distance: Math.abs(item.x - home) }));
      });
      const edge = (item: (typeof items)[number]["item"]) => CARD_BUDGET.width / 2 - item.w / 2 - 0.002;
      const clamped = items.filter(({ item }) => Math.abs(Math.abs(item.x) - edge(item)) <= 0.001);
      const free = items.filter(({ item }) => Math.abs(Math.abs(item.x) - edge(item)) > 0.001);

      // Assert
      expect(clamped.length).toBeGreaterThan(0);

      expectFills(
        free.map(({ distance }) => distance),
        0.35 - 0.001,
        0.65 + 0.001,
        0.01,
      );

      expect(items.every(({ item }) => Math.abs(item.x) <= edge(item) + 0.001)).toBe(true);
    });

    it("散らすものは ±20 度傾け、床から 0〜0.2 の深さに置く", () => {
      // Act
      const items = towers(300).flatMap(({ layout }) => layout.loose);

      // Assert
      expectFills(
        items.map((item) => item.rotation),
        -20,
        20,
        1,
      );
      expectFills(
        items.map((item) => item.y),
        -LOOSE_DROP,
        0,
        0.01,
      );
    });
  });
});
