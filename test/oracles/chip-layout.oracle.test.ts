/**
 * カードに積むチップの置き方（`layoutPile`）のオラクル。置いた順のチップから返る置き場所が、カードの山の帯に収まり、
 * チームごとに賭けた額を正しく見せ、置き足しで前のチップが動かないことを、生成したチップの並びで確かめる。
 * 持ち主は `src/client/chip-layout.ts`（入口は layoutPile。両替と揺らぎの計算を含む）。
 *
 * ```ts
 * layoutPile(chips, teamIds) // → どの絵も幅 3.1、高さ 2.15 の帯に収まる（100 のチップの直径が単位）
 * layoutPile(chips, teamIds) // → チームごとに、絵の1枚目の額面の合計 = そのチームが賭けた額
 * layoutPile([...chips, next], teamIds) // → 両替も詰めもなく列の数も同じなら、前の絵はどれも同じ場所
 * layoutPile(chips, teamIds, "t2") // → 山があれば t2 の最後の列の上の端、なければ1枚置いたときの列の足もと
 * layoutPile(ladder, teamIds) // → 10 < 100 < 500 < 1000 < 5000 の順に、見た目の量（絵の面積の合計）が増える
 * ```
 *
 * 間違えやすいのは、いちばん上の絵だけを帯に収めることだ。6枚の絵で見せる 500 の上に 10 を1枚置くと、10 の絵は
 * 帯に入っても、その下の 500 の厚い絵が上にはみ出すことがある（見つかった反例を、作った履歴に残した）。
 *
 * 動く部分は3つある。持ち分（チームが広がってよい列の数 × 1列の段数）、両替（持ち分を超えたら、返事待ちでない
 * いちばん小さい額面の古いチップから大きい額面に替える）、詰め（両替しても収まらない列は段の間を詰める）。
 *
 * 法則（どれも chip-layout.ts の冒頭の説明 1〜7 と、styles の .pile の帯の大きさから）:
 * - 帯: どの入力でも、どの絵も列も散らすものも、カードの帯（下の BAND の幅と高さ、散らすものは床から BAND.drop まで）に収まる。
 * - 額: チームの色ごとに、絵の1枚目（part 0）の額面の合計はそのチームが賭けた額と同じ。total は全部の額。
 * - 返事待ち: 返事待ちのチップは両替せず、置いた opId の名前と額面のまま、返事待ちの印を付けて見せる。
 * - 動かない: 1枚置き足したとき、両替が起きず（前の絵の名前が全部残る）、どの列も段数を超えて詰めていなければ、
 *   前の絵の段と傾きは変わらない。さらに列の数も同じなら、前の絵の置き場所はそのまま。
 * - 両替: 両替しないで見せた絵の数がチームの持ち分に収まれば両替しない。持ち分を超えて見せているチームには、
 *   もう両替できる組（返事待ちでない同じ額面が、1つ上の額面1枚になる枚数）が残っていない。
 * - 揺らぎ: どの絵も自分の列の x から少しだけ（下の JITTER）ずれ、少しだけ傾く。2枚以上あれば傾きはどれも同じではない。
 * - 量: 他チームのどんな山の横でも、1チームの 10、100、500、500×2、500×10 の順に絵の面積の合計がはっきり増え、
 *   100×10 は 500 1枚より多い。
 * - 同じ入力: 入力を写しても同じ置き方。
 * - 行き先: 上の表の4行目。
 * - 先頭のチーム、散らすもの、名前、描く順: 先頭はいちばん多く賭けた1チームの色（並びにないか同じ額なら -1）。
 *   散らすものは賭けが 1000 未満のチームにはなく、1000 以上で現れ、額が増えて減ることはない。絵と列と散らすものの
 *   名前は重ならない。4列からは左から奥と手前に互い違いに立て、奥の列から描く。3列までは床に立てる。
 *
 * オラクルの見方: モデルは入力（チームごとの額、返事待ちのチップ）だけから、見せるべき額と名前を出す。置き場所の数値は
 * モデルでは出さず、帯（不等式）、置き足しの前後（関係）、量の順序（関係）で判定する。列は、出力の絵を level が 0 に
 * 戻るところで区切って数える（列ごとの段の数は公開の出力から読める）。
 *
 * 限界: 揺らぎの散らばり方、列の間隔、チップの大きさの比（1〜3チームでカードの 1/3 ほど）は、数値の決めごとで法則にしていない。
 * チームは8つまで（ルームの上限 MAX_TEAMS の5つより多くても並べられることも確かめる）で、並びにないチームも同じ8つのうちから出す。
 */
import { guarded } from "./crash";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import * as fc from "fast-check";
import type { PileChip, PileLayout } from "../../src/client/chip-layout";

const TEAMS = ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"];
/** 賭けに使えるチップ（トレイの額面）。 */
const AMOUNTS = [10, 50, 100, 500] as const;
/** 足もとに散らすものが出始める額（説明 5）。 */
const LOOSE_FROM = 1000;
/** 丸めの誤差。置き場所は小数3桁に丸めて返す。 */
const EPS = 1e-9;
/** 1枚のカードに置かれるチップの数の上限（文法）。8チームが 500 ずつ置いても 15 枚ほどなので、十分に広い。 */
const MAX_CHIPS = 120;
/**
 * カードの山の帯（設計の数。chip-layout.ts が CARD_BUDGET として ChipPile に渡し、styles の .pile の大きさになる）。
 * 列は全チームで8本まで、1チームは3本まで、1列に8段まで積んでから詰める。幅 3.1、高さ 2.15（100 のチップの直径が単位）。
 * 散らすものは床から 0.2 まで下に置いてよい。
 */
const BAND = { columns: 8, teamColumns: 3, levels: 8, width: 3.1, height: 2.15, drop: 0.2 };
/** 1枚のチップ（1回の賭け）を何枚の絵で見せるか（説明 1。飛ぶチップの数と同じ。effects/flight.ts）。 */
const SHOWN = { 10: 1, 50: 2, 100: 3, 500: 6 } as const;
/** 額面の並び（トレイの4つと、両替で見せるだけの金のチップ 1000、5000）。両替は、同じ額になる枚数を1つ上の額面1枚にする。 */
const DENOMS = [10, 50, 100, 500, 1000, 5000];
const COLOUR_UP = DENOMS.slice(0, -1).map((denom, i) => [denom, DENOMS[i + 1]! / denom] as const);
/** 揺らぎの幅（説明 6 の「小さな揺らぎ」。設計の数）: 列の x から 0.05 まで、傾きは 5 度まで。 */
const JITTER = { x: 0.05, degrees: 5 };
/**
 * 計算の量の法則（work bound）: 同じ履歴で、本物より多く計算しない。両替や詰めの繰り返しが止まらない壊し方を、
 * 終わらないまま待たずに断る。
 */
const WORK = { ratio: 1 };
/** 本物の置き方。読み込みで投げた例外も観察にするため、駆動の中で読み込む。 */
const production = async () => import("../../src/client/chip-layout");

// ---- Arrange: 履歴の文法 ----

type ChipPlan = { team: number; amount: (typeof AMOUNTS)[number]; pending: boolean };
/** 置いた順のチップ、置き足す1枚、行き先を聞くチーム、端末が知っているチームの数（残りは届いたばかり）。 */
type History = { chips: ChipPlan[]; next: ChipPlan; landing: number; known: number };

const chipArb = fc.record({
  team: fc.integer({ min: 0, max: TEAMS.length - 1 }),
  amount: fc.constantFrom(...AMOUNTS),
  pending: fc.boolean(),
});
const arbitrary = fc.record({
  chips: fc.array(chipArb, { maxLength: MAX_CHIPS, size: "medium" }),
  next: chipArb,
  landing: fc.integer({ min: 0, max: TEAMS.length - 1 }),
  known: fc.integer({ min: 1, max: TEAMS.length }),
});

/** 作った履歴も文法の長さの上限に収める。 */
const within = (chips: ChipPlan[]) => chips.slice(0, MAX_CHIPS);
const toChips = (plans: readonly ChipPlan[], prefix = "p"): PileChip[] =>
  plans.map((each, i) => ({
    opId: `${prefix}${i}`,
    teamId: TEAMS[each.team]!,
    amount: each.amount,
    pending: each.pending,
  }));
const repeat = (team: number, amount: ChipPlan["amount"], count: number, pending = false): ChipPlan[] =>
  Array.from({ length: count }, () => ({ team, amount, pending }));
/** 「チーム番号 額 [待ち]」の並び。 */
const pile = (...list: string[]): ChipPlan[] =>
  list.map((each) => {
    const [team, amount, pending] = each.split(" ");
    return { team: Number(team), amount: Number(amount) as ChipPlan["amount"], pending: pending === "待ち" };
  });

/** 法則が要る局面を、どれも作った履歴で必ず通す。 */
const constructed = [
  {
    name: "8チームが同じカードに賭ける",
    enters: ["8チーム"],
    build: (base: History): History => ({
      ...base,
      chips: within([...TEAMS.map((_, team) => ({ team, amount: 10 as const, pending: false })), ...base.chips]),
      known: TEAMS.length,
    }),
  },
  {
    // 見つかった反例: t6 の列のいちばん上は 10 だが、その下の 500 がはみ出していた
    name: "薄いチップの下の厚いチップ",
    enters: ["8チーム"],
    build: (base: History): History => ({
      ...base,
      chips: within([
        ...pile("0 10", "5 10", "7 10", "5 500", "6 10", "4 10", "5 500 待ち", "5 10"),
        ...TEAMS.map((_, team) => ({ team, amount: 10 as const, pending: false })),
      ]),
      known: TEAMS.length,
    }),
  },
  {
    // 見つかった反例: 置き場所と高さを丸めた分だけはみ出していた
    name: "丸めの分のはみ出し",
    enters: ["8チーム"],
    build: (base: History): History => ({
      ...base,
      chips: within([
        ...pile("6 500 待ち", "7 10", "0 10", "2 10", "6 500", "1 10", "6 50", "5 10", "6 500"),
        ...TEAMS.map((_, team) => ({ team, amount: 10 as const, pending: false })),
      ]),
      known: TEAMS.length,
    }),
  },
  {
    name: "持ち分を超えて両替する",
    enters: ["両替"],
    build: (base: History): History => ({
      ...base,
      chips: [
        ...repeat(0, 10, 20),
        ...TEAMS.slice(1).map((_, i) => ({ team: i + 1, amount: 10 as const, pending: false })),
      ],
    }),
  },
  {
    // 1チームが、どの額面の両替も起きる順に置く（500×10 で金の 1000 と 5000、100×5、50×2、10×5）。ほかの7チームは1枚ずつ
    name: "どの額面も両替する",
    enters: ["両替", "8チーム"],
    build: (base: History): History => ({
      ...base,
      chips: [
        ...repeat(0, 500, 10),
        ...repeat(0, 100, 5),
        ...repeat(0, 50, 2),
        ...repeat(0, 10, 5),
        ...TEAMS.slice(1).map((_, i) => ({ team: i + 1, amount: 10 as const, pending: false })),
      ],
      known: TEAMS.length,
    }),
  },
  {
    name: "返事待ちばかりで両替できずに詰める",
    enters: ["詰め"],
    build: (base: History): History => ({
      ...base,
      chips: [
        ...repeat(0, 10, 12, true),
        ...TEAMS.slice(1).map((_, i) => ({ team: i + 1, amount: 10 as const, pending: false })),
      ],
      next: { team: 0, amount: 10, pending: true },
    }),
  },
  {
    name: "置き足しで列が増える",
    enters: ["列が増える"],
    build: (base: History): History => ({
      ...base,
      chips: repeat(0, 10, 8),
      next: { team: 0, amount: 10, pending: false },
    }),
  },
  {
    name: "置き足しても列は同じ",
    enters: ["そのまま積む"],
    build: (base: History): History => ({
      ...base,
      chips: pile("0 100", "1 500", "0 10"),
      next: { team: 1, amount: 10, pending: false },
    }),
  },
  {
    name: "山のないチームの行き先",
    enters: ["山のない行き先"],
    build: (base: History): History => ({ ...base, chips: pile("1 100", "2 50"), landing: 0 }),
  },
  {
    name: "山のあるチームの行き先",
    enters: ["山のある行き先"],
    build: (base: History): History => ({ ...base, chips: pile("1 100", "0 500", "0 10"), landing: 0 }),
  },
  {
    name: "届いたばかりのチーム",
    enters: ["並びにないチーム"],
    build: (base: History): History => ({
      ...base,
      chips: within([...pile("0 100", "7 500"), ...base.chips]),
      known: 3,
    }),
  },
  {
    name: "足もとに散らす",
    enters: ["散らす"],
    build: (base: History): History => ({ ...base, chips: within([...repeat(0, 500, 10), ...base.chips]) }),
  },
  {
    name: "4列から互い違い",
    enters: ["互い違い"],
    build: (base: History): History => ({
      ...base,
      chips: pile("0 500", "0 100", "1 500", "1 100"),
      known: TEAMS.length,
    }),
  },
  {
    name: "賭けがない",
    enters: ["空"],
    build: (base: History): History => ({ ...base, chips: [] }),
  },
];
const states = [
  "8チーム",
  "両替",
  "詰め",
  "列が増える",
  "そのまま積む",
  "山のない行き先",
  "山のある行き先",
  "並びにないチーム",
  "散らす",
  "互い違い",
  "空",
];
const histories = { arbitrary, runs: 60, fixedSeeds: [20_261_206], constructed, states, bases: 2 };

// ---- Act: 本物の layoutPile に通して、公開の出力を記録する ----

/** 出力の絵を、level が 0 に戻るところで列に区切り、列ごとの絵の数を返す（列の並びは columns と同じ）。 */
const partsPerColumn = (layout: PileLayout) => {
  const counts: number[] = [];
  for (const chip of layout.chips) {
    if (chip.level === 0) counts.push(0);
    // 最初の level 0 より前の絵は、どの列にも数えない
    const last = counts.length - 1;
    if (last >= 0) counts[last] = (counts[last] ?? 0) + 1;
  }
  return counts;
};

type Run = { before: PileLayout; after: PileLayout; again: PileLayout };
async function drive(history: History, observe: (checkpoint: string, value: unknown) => void): Promise<Run> {
  const { layoutPile } = await production();
  const teamIds = TEAMS.slice(0, history.known);
  const chips = toChips(history.chips);
  const landingTeam = TEAMS[history.landing]!;
  const before = layoutPile(chips, teamIds, landingTeam);
  const after = layoutPile([...chips, ...toChips([history.next], "next")], teamIds);
  // 同じ中身の写しを渡す
  const again = layoutPile(structuredClone(chips), [...teamIds], landingTeam);
  observe("before", before);
  observe("after", after);
  observe("again", again);
  // 行き先の決まり（説明 7）を確かめるため、そのチームに1枚置いたときの山も記録する
  observe("probe", layoutPile([...chips, { opId: "probe", teamId: landingTeam, amount: 10, pending: true }], teamIds));
  return { before, after, again };
}
const valueOf = (trace: readonly Observation[], checkpoint: string) =>
  trace.find((each) => each.checkpoint === checkpoint)?.value as PileLayout;

/** 列ごとの絵（絵は列の順に並び、列は level が 0 に戻るところで区切れる）。 */
const partsByColumn = (layout: PileLayout) => {
  const counts = partsPerColumn(layout);
  let at = 0;
  return layout.columns.map((column, i) => {
    const parts = layout.chips.slice(at, at + counts[i]!);
    at += counts[i]!;
    return { column, parts };
  });
};
/** 額の組（並べ方は比べない。4列からは列を奥から描くので、出力の絵の並びは置いた順と限らない）。 */
const ascending = (amounts: readonly number[]) => amounts.toSorted((a, b) => a - b);
/** あるチームの絵（列の順）。 */
const partsOfTeam = (layout: PileLayout, teamId: string) =>
  partsByColumn(layout).flatMap(({ column, parts }) => (column.teamId === teamId ? parts : []));

/** 局面に入ったか（作った履歴が局面を通ったことの印）。計画と出力から決める。 */
function reachedOf(history: History, trace: readonly Observation[]): string[] {
  const before = valueOf(trace, "before");
  const after = valueOf(trace, "after");
  const reached: string[] = [];
  const teams = new Set(history.chips.map((each) => each.team));
  if (teams.size === TEAMS.length) reached.push("8チーム");
  if (before.chips.some((each) => each.part === 0 && !history.chips.some((_, i) => `p${i}` === each.key))) {
    reached.push("両替");
  }
  if (partsPerColumn(before).some((n) => n > BAND.levels)) reached.push("詰め");
  if (after.columns.length > before.columns.length) reached.push("列が増える");
  if (after.columns.length === before.columns.length && history.chips.length > 0) reached.push("そのまま積む");
  if (history.chips.some((each) => each.team === history.landing)) reached.push("山のある行き先");
  else reached.push("山のない行き先");
  if (history.chips.some((each) => each.team >= history.known)) reached.push("並びにないチーム");
  if (before.loose.length > 0) reached.push("散らす");
  if (before.columns.length > 3) reached.push("互い違い");
  if (history.chips.length === 0) reached.push("空");
  return reached;
}

// ---- Assert: モデル（入力だけから）と判定 ----

/** チームの色の番号（並びにないチームはまとめて並びの数）ごとの賭けた額。 */
function stakesByColour(history: History): Map<number, number> {
  const stakes = new Map<number, number>();
  for (const each of history.chips) {
    const colour = Math.min(each.team, history.known);
    stakes.set(colour, (stakes.get(colour) ?? 0) + each.amount);
  }
  return stakes;
}
/** チームごとの賭けた額（チームの名前で）。 */
function stakesByTeam(chips: readonly ChipPlan[]): Map<number, number> {
  const stakes = new Map<number, number>();
  for (const each of chips) stakes.set(each.team, (stakes.get(each.team) ?? 0) + each.amount);
  return stakes;
}

const sum = (values: Iterable<number>) => [...values].reduce((a, b) => a + b, 0);

/** 量のはしご（説明 1、2）: 10、100、500、1000、5000。 */
const LADDER: ChipPlan["amount"][][] = [[10], [100], [500], [500, 500], Array.from({ length: 10 }, () => 500 as const)];
const area = (layout: PileLayout, colour: number) =>
  sum(layout.chips.filter((each) => each.team === colour).map((each) => each.w * each.h));

const law = (
  statement: string,
  limits = "揺らぎ、列の間隔、チップの大きさの比は数値の決めごとで、ここでは判定しない。",
) => ({
  statement,
  authority:
    "src/client/chip-layout.ts の冒頭の説明 1〜7、styles の .pile（帯の高さと幅は CARD_BUDGET として渡す設計の数）",
  limits,
});

// 帯
oracleProperty(
  guarded({
    id: "chip-layout: 帯に収まる",
    law: law(
      "どの入力でも、どの絵、列、散らすものも、カードの帯（幅 3.1、高さ 2.15、散らすものは床から 0.2 まで下）に収まり、列は8本まで。",
    ),
    owns: ["src/client/chip-layout.ts"],
    work: WORK,
    histories,
    model: () => ({
      halfWidth: BAND.width / 2,
      height: BAND.height,
      columns: BAND.columns,
      drop: BAND.drop,
    }),
    driver: async (history, observe) => {
      await drive(history, observe);
    },
    reached: (history, trace) => reachedOf(history, trace),
    check: (_history, trace, budget) => {
      for (const checkpoint of ["before", "after"]) {
        const { chips, columns, loose } = valueOf(trace, checkpoint);
        const outside = [
          ...chips.filter(
            (chip) =>
              Math.abs(chip.x) + chip.w / 2 > budget.halfWidth + EPS ||
              chip.y < -EPS ||
              chip.y + chip.h > budget.height + EPS,
          ),
          ...columns.filter(
            (column) => Math.abs(column.x) + column.w / 2 > budget.halfWidth + EPS || column.top > budget.height + EPS,
          ),
          ...loose.filter(
            (item) =>
              Math.abs(item.x) + item.w / 2 > budget.halfWidth + EPS || item.y < -budget.drop - EPS || item.y > EPS,
          ),
        ];
        const verdict =
          differs(checkpoint, "帯", outside, []) ??
          differs(checkpoint, "帯", columns.length <= budget.columns, true, `列が ${columns.length} 本`);
        if (verdict) return verdict;
      }
      return pass;
    },
    calibrations: [
      {
        name: "いちばん上の絵が帯の上にはみ出す",
        law: "帯",
        history: { constructed: "薄いチップの下の厚いチップ" },
        corrupt: (trace) =>
          trace.map((each) => {
            if (each.checkpoint !== "before") return each;
            const layout = structuredClone(each.value as PileLayout);
            // 上の端がいちばん高い絵（同じ高さなら先の方）
            const top = layout.chips.toSorted((a, b) => b.y + b.h - (a.y + a.h))[0]!;
            top.y = BAND.height - top.h + 0.01;
            return { ...each, value: layout };
          }),
      },
    ],
  }),
);

// 額と返事待ち
oracleProperty(
  guarded({
    id: "chip-layout: 見せる額と返事待ち",
    law: law(
      "チームの色ごとに、絵の1枚目の額面の合計はそのチームが賭けた額で、total は全部の額。返事待ちのチップは置いた opId の名前と額面のまま、返事待ちの印を付けて見せ、ほかの絵に返事待ちの印はない。",
    ),
    owns: ["src/client/chip-layout.ts"],
    work: WORK,
    histories,
    model: (history) => ({
      stakes: Object.fromEntries([...stakesByColour(history)].toSorted(([a], [b]) => a - b)),
      total: sum(history.chips.map((each) => each.amount)),
      pending: history.chips.flatMap((each, i) => (each.pending ? [{ key: `p${i}`, denom: each.amount }] : [])),
    }),
    driver: async (history, observe) => {
      await drive(history, observe);
    },
    reached: (history, trace) => reachedOf(history, trace),
    check: (_history, trace, expected) => {
      const { chips, total } = valueOf(trace, "before");
      const shown = new Map<number, number>();
      for (const each of chips) if (each.part === 0) shown.set(each.team, (shown.get(each.team) ?? 0) + each.denom);
      // 描く順は列の順なので、置いた順に並べ直して比べる
      const pendingShown = chips
        .filter((each) => each.part === 0 && each.pending)
        .map((each) => ({ key: each.key, denom: each.denom }))
        .toSorted((a, b) => Number(a.key.slice(1)) - Number(b.key.slice(1)));
      const pendingParts = chips.filter((each) => each.pending).map((each) => each.unit);
      return (
        differs("before", "額", Object.fromEntries([...shown].toSorted(([a], [b]) => a - b)), expected.stakes) ??
        differs("before", "額", total, expected.total, "total が賭けた額の合計と違う") ??
        differs("before", "返事待ち", pendingShown, expected.pending) ??
        differs(
          "before",
          "返事待ち",
          pendingParts.every((unit) => expected.pending.some((each) => each.key === unit)),
          true,
          "返事待ちでないチップの絵に返事待ちの印がある",
        ) ??
        pass
      );
    },
    calibrations: [
      {
        name: "両替で1枚分の額を落とす",
        law: "額",
        history: { constructed: "持ち分を超えて両替する" },
        corrupt: (trace) =>
          trace.map((each) => {
            if (each.checkpoint !== "before") return each;
            const layout = structuredClone(each.value as PileLayout);
            const dropped = layout.chips.findIndex((chip) => chip.part === 0 && chip.team === 0);
            layout.chips.splice(dropped, 1);
            return { ...each, value: layout };
          }),
      },
      {
        name: "返事待ちのチップを両替する",
        law: "返事待ち",
        history: { constructed: "返事待ちばかりで両替できずに詰める" },
        corrupt: (trace) =>
          trace.map((each) => {
            if (each.checkpoint !== "before") return each;
            const layout = structuredClone(each.value as PileLayout);
            const first = layout.chips.find((chip) => chip.pending)!;
            first.pending = false;
            return { ...each, value: layout };
          }),
      },
    ],
  }),
);

// 両替
oracleProperty(
  guarded({
    id: "chip-layout: 両替は持ち分を超えたときだけ",
    law: law(
      "チームの持ち分（8本の列をチームの数で分けた本数、1〜3本 × 8段）について、両替しないで見せた絵の枚数（10 は1枚、50 は2枚、100 は3枚、500 は6枚）が持ち分に収まるチームは両替しない（絵の1枚目の額面の組が、置いた額の組と同じ）。持ち分を超えて見せているチームには、まだ両替できる組（返事待ちでない 10 が5枚、50 が2枚、100 が5枚、500 が2枚、1000 が5枚）が残っていない。",
    ),
    owns: ["src/client/chip-layout.ts"],
    work: WORK,
    histories,
    model: (history) => {
      const teams = [...new Set(history.chips.map((each) => each.team))];
      const share = Math.max(1, Math.min(BAND.teamColumns, Math.floor(BAND.columns / teams.length)));
      const budget = share * BAND.levels;
      return teams.map((team) => {
        const own = history.chips.filter((each) => each.team === team);
        const shown = sum(own.map((each) => SHOWN[each.amount]));
        return {
          teamId: TEAMS[team]!,
          budget,
          amounts: shown <= budget ? ascending(own.map((each) => each.amount)) : null,
        };
      });
    },
    driver: async (history, observe) => {
      await drive(history, observe);
    },
    reached: (history, trace) => reachedOf(history, trace),
    check: (_history, trace, expected) => {
      const before = valueOf(trace, "before");
      for (const { teamId, budget, amounts } of expected) {
        const parts = partsOfTeam(before, teamId);
        const firsts = parts.filter((each) => each.part === 0);
        const left = COLOUR_UP.flatMap(([denom, count]) =>
          firsts.filter((each) => each.denom === denom && !each.pending).length >= count ? [denom] : [],
        );
        const verdict =
          amounts === null
            ? parts.length > budget
              ? differs(
                  "before",
                  "両替し尽くす",
                  left,
                  [],
                  `${teamId} は持ち分を超えているのに、両替できる組が残っている`,
                )
              : undefined
            : differs(
                "before",
                "両替しない",
                ascending(firsts.map((each) => each.denom)),
                amounts,
                `${teamId} は持ち分に収まるのに両替した`,
              );
        if (verdict) return verdict;
      }
      return pass;
    },
    calibrations: [
      {
        name: "持ち分を超えても 10 を両替しない",
        law: "両替し尽くす",
        history: { constructed: "どの額面も両替する" },
        corrupt: (trace) =>
          trace.map((each) => {
            if (each.checkpoint !== "before") return each;
            const layout = structuredClone(each.value as PileLayout);
            const counts = partsPerColumn(layout);
            const first = layout.columns.findIndex((column) => column.teamId === "t1");
            const start = sum(counts.slice(0, first));
            const tens = Array.from({ length: 20 }, (_, level) => ({
              ...layout.chips[start]!,
              key: `ten${level}`,
              part: 0,
              denom: 10 as const,
              level,
              pending: false,
            }));
            layout.chips.splice(start, counts[first]!, ...tens);
            return { ...each, value: layout };
          }),
      },
      {
        name: "持ち分に収まるのに 100 を 500 にする",
        law: "両替しない",
        history: { constructed: "置き足しても列は同じ" },
        corrupt: (trace) =>
          trace.map((each) => {
            if (each.checkpoint !== "before") return each;
            const layout = structuredClone(each.value as PileLayout);
            layout.chips.find((chip) => chip.denom === 100 && chip.part === 0)!.denom = 500;
            return { ...each, value: layout };
          }),
      },
    ],
  }),
);

// 揺らぎ
oracleProperty(
  guarded({
    id: "chip-layout: 小さな揺らぎ",
    law: law(
      "どの絵も、x は自分の列の x から 0.05 以内、傾きは 5 度以内。揺らぎは opId から決まり、2枚以上の絵のある山では、傾きがどれも同じにはならない。",
      "揺らぎの散らばり方（分布）は判定しない。2枚の絵の傾きがたまたま同じになることは許す。",
    ),
    owns: ["src/client/chip-layout.ts"],
    work: WORK,
    histories,
    model: () => JITTER,
    driver: async (history, observe) => {
      await drive(history, observe);
    },
    reached: (history, trace) => reachedOf(history, trace),
    check: (_history, trace, jitter) => {
      const before = valueOf(trace, "before");
      const wide = partsByColumn(before).flatMap(({ column, parts }) =>
        parts.filter(
          (part) => Math.abs(part.x - column.x) > jitter.x + 0.0015 || Math.abs(part.rotation) > jitter.degrees + EPS,
        ),
      );
      const turns = new Set(before.chips.map((part) => part.rotation));
      return (
        differs(
          "before",
          "小さな揺らぎ",
          wide.map((part) => part.key),
          [],
        ) ??
        differs("before", "揺らぎがある", before.chips.length < 2 || turns.size > 1, true, "どの絵も同じ傾き") ??
        pass
      );
    },
    calibrations: [
      {
        name: "揺らぎがない",
        law: "揺らぎがある",
        history: { constructed: "置き足しても列は同じ" },
        corrupt: (trace) =>
          trace.map((each) => {
            if (each.checkpoint !== "before") return each;
            const layout = structuredClone(each.value as PileLayout);
            for (const chip of layout.chips) chip.rotation = 0;
            return { ...each, value: layout };
          }),
      },
    ],
  }),
);

// 置き足しても動かない
oracleProperty(
  guarded({
    id: "chip-layout: 置き足しても前の絵は動かない",
    law: law(
      "1枚置き足したとき、両替が起きず（前の絵の名前が全部残る）、前後どちらの列も段数を超えて詰めていなければ、前の絵の段と傾きは変わらない。さらに列の数も同じなら、前の絵の置き場所（x、y、w、h）もそのまま。",
    ),
    owns: ["src/client/chip-layout.ts"],
    work: WORK,
    histories,
    model: () => "unchanged" as const,
    driver: async (history, observe) => {
      await drive(history, observe);
    },
    reached: (history, trace) => reachedOf(history, trace),
    check: (_history, trace) => {
      const before = valueOf(trace, "before");
      const after = valueOf(trace, "after");
      const byKey = new Map(after.chips.map((each) => [each.key, each]));
      // 前提: 両替がなく、詰めた列がない
      if (!before.chips.every((each) => byKey.has(each.key))) return pass;
      if ([...partsPerColumn(before), ...partsPerColumn(after)].some((n) => n > BAND.levels)) return pass;
      const sameColumns = before.columns.length === after.columns.length;
      const moved = before.chips.flatMap((each) => {
        const now = byKey.get(each.key)!;
        const keep = sameColumns
          ? (["level", "rotation", "x", "y", "w", "h"] as const)
          : (["level", "rotation"] as const);
        return keep.some((field) => now[field] !== each[field]) ? [{ key: each.key, before: each, after: now }] : [];
      });
      return differs("after", "動かない", moved, []) ?? pass;
    },
    calibrations: [
      {
        name: "置き足すと前の絵が少し横に動く",
        law: "動かない",
        history: { constructed: "置き足しても列は同じ" },
        corrupt: (trace) =>
          trace.map((each) => {
            if (each.checkpoint !== "after") return each;
            const layout = structuredClone(each.value as PileLayout);
            layout.chips[0]!.x += 0.001;
            return { ...each, value: layout };
          }),
      },
    ],
  }),
);

// 量の順序
type LadderHistory = { background: ChipPlan[] };
/** t1 のほかのチームのチップ。 */
const otherChipArb = fc.record({
  team: fc.integer({ min: 1, max: TEAMS.length - 1 }),
  amount: fc.constantFrom(...AMOUNTS),
  pending: fc.boolean(),
});
oracleProperty(
  guarded({
    id: "chip-layout: 大きい額ほど見た目の量が多い",
    law: law(
      "ほかのチームのどんな山の横でも、1チーム（t1）が 10、100、500、500×2、500×10 を賭けた山の絵の面積の合計は、この順にはっきり増え、100×10 の山は 500 1枚の山より多い。",
      "見た目の量は絵の面積（w × h）の合計で測る。体積や列の高さは測らない。",
    ),
    owns: ["src/client/chip-layout.ts"],
    work: WORK,
    histories: {
      arbitrary: fc.record({
        background: fc.array(otherChipArb, { maxLength: 80 }),
      }),
      runs: 40,
      fixedSeeds: [20_261_206],
      bases: 2,
      constructed: [
        { name: "ほかに賭けがない", enters: ["1チーム"], build: (): LadderHistory => ({ background: [] }) },
        {
          name: "7チームの山の横",
          enters: ["8チーム"],
          build: (base: LadderHistory): LadderHistory => ({
            background: [
              ...TEAMS.slice(1).map((_, i) => ({ team: i + 1, amount: 500 as const, pending: false })),
              ...base.background,
            ],
          }),
        },
      ],
      states: ["1チーム", "8チーム"],
    },
    model: () => "increasing" as const,
    driver: async ({ background }, observe) => {
      const { layoutPile } = await production();
      const back = toChips(background, "b");
      const rungs = [...LADDER, Array.from({ length: 10 }, () => 100 as const)].map((amounts) =>
        layoutPile(
          [...back, ...amounts.map((amount, i) => ({ opId: `m${i}`, teamId: "t1", amount, pending: false }))],
          TEAMS,
        ),
      );
      observe(
        "areas",
        rungs.map((layout) => area(layout, 0)),
      );
    },
    reached: (history) => [
      new Set(history.background.map((each) => each.team)).size === TEAMS.length - 1 ? "8チーム" : "1チーム",
    ],
    check: (_history, trace) => {
      const areas = trace.find((each) => each.checkpoint === "areas")!.value as number[];
      const ladder = areas.slice(0, LADDER.length);
      const flat = ladder.flatMap((value, i) => (i > 0 && !(value > ladder[i - 1]!) ? [i] : []));
      return (
        differs("areas", "量", flat, [], "はしごの次の段で量が増えていない") ??
        differs("areas", "量", areas.at(-1)! > areas[2]!, true, "100×10 が 500 1枚より少ない") ??
        pass
      );
    },
    calibrations: [
      {
        name: "500×2 が 500 1枚と同じに見える",
        law: "量",
        history: { constructed: "ほかに賭けがない" },
        corrupt: (trace) =>
          trace.map((each) => {
            if (each.checkpoint !== "areas") return each;
            const areas = [...(each.value as number[])];
            areas[3] = areas[2]!;
            return { ...each, value: areas };
          }),
      },
    ],
  }),
);

// 同じ入力、行き先、先頭のチーム、散らすもの、名前、描く順
oracleProperty(
  guarded({
    id: "chip-layout: 同じ入力と行き先",
    law: law(
      "入力を写して渡しても同じ置き方になる。行き先は、そのチームの山があれば最後の列（last）の x と上の端（top）、なければ1枚置いたときにそのチームの列が立つ x と足もと（y）。行き先を聞かなければ landing はない。",
    ),
    owns: ["src/client/chip-layout.ts"],
    work: WORK,
    histories,
    model: () => "consistent" as const,
    driver: async (history, observe) => {
      const { layoutPile } = await production();
      await drive(history, observe);
      observe("unasked", layoutPile(toChips(history.chips), TEAMS.slice(0, history.known)).landing ?? null);
    },
    reached: (history, trace) => reachedOf(history, trace),
    check: (history, trace) => {
      const before = valueOf(trace, "before");
      const probe = valueOf(trace, "probe");
      const team = TEAMS[history.landing]!;
      const last = before.columns.filter((each) => each.teamId === team && each.last);
      const home = probe.columns.find((each) => each.teamId === team)!;
      const expected = last.length > 0 ? { x: last[0]!.x, y: last[0]!.top } : { x: home.x, y: home.y };
      return (
        differs("again", "同じ入力", valueOf(trace, "again"), before) ??
        differs("before", "行き先", last.length <= 1, true, "チームの最後の列が2本ある") ??
        differs("before", "行き先", before.landing, expected) ??
        differs("unasked", "行き先", trace.find((each) => each.checkpoint === "unasked")!.value, null) ??
        pass
      );
    },
    calibrations: [
      {
        name: "行き先を最後の列の足もとにする",
        law: "行き先",
        history: { constructed: "山のあるチームの行き先" },
        corrupt: (trace) =>
          trace.map((each) => {
            if (each.checkpoint !== "before" && each.checkpoint !== "again") return each;
            const layout = structuredClone(each.value as PileLayout);
            const column = layout.columns.find((candidate) => candidate.teamId === "t1" && candidate.last)!;
            layout.landing = { x: column.x, y: column.y };
            return { ...each, value: layout };
          }),
      },
    ],
  }),
);

oracleProperty(
  guarded({
    id: "chip-layout: 先頭のチーム、散らすもの、名前、描く順",
    law: law(
      "lead はいちばん多く賭けた1チームの並びの番号で、賭けがない、いちばん多いチームが並んだ、並びにないチームなら -1。散らすものは賭けが 1000 未満のチームにはなく、1000 以上で現れ、1枚置き足しても減らない。絵、列、散らすものの名前は重ならない。3列までは床に立て、4列からは左から奥と手前に互い違いに立て、奥の列（と、その絵）から描く。列は左からチームの並び順。",
    ),
    owns: ["src/client/chip-layout.ts"],
    work: WORK,
    histories,
    model: (history) => {
      const stakes = stakesByTeam(history.chips);
      const top = Math.max(0, ...stakes.values());
      const leaders = [...stakes].filter(([, stake]) => stake === top).map(([team]) => team);
      const lead = leaders.length === 1 && leaders[0]! < history.known ? leaders[0]! : -1;
      // 散らすものはチームごとの額で決まる。並びにないチームは同じ色にまとまるので、どれか1チームが 1000 以上なら現れる
      const hasLoose: Record<number, boolean> = {};
      for (const [team, stake] of [...stakes].toSorted(([a], [b]) => a - b)) {
        const colour = Math.min(team, history.known);
        hasLoose[colour] = (hasLoose[colour] ?? false) || stake >= LOOSE_FROM;
      }
      return { lead, hasLoose };
    },
    driver: async (history, observe) => {
      await drive(history, observe);
    },
    reached: (history, trace) => reachedOf(history, trace),
    check: (history, trace, expected) => {
      const before = valueOf(trace, "before");
      const after = valueOf(trace, "after");
      const looseOf = (layout: PileLayout, colour: number) =>
        layout.loose.filter((each) => each.team === colour).length;
      const colours = Object.keys(expected.hasLoose).map(Number);
      const hasLoose = Object.fromEntries(colours.map((colour) => [colour, looseOf(before, colour) > 0]));
      const shrunk = colours.filter((colour) => looseOf(after, colour) < looseOf(before, colour));
      const duplicates = [before.chips, before.columns, before.loose].flatMap((items) => {
        const keys = items.map((each) => each.key);
        return keys.filter((key, i) => keys.indexOf(key) !== i);
      });
      // 描く順: 奥（床より上）の列がすべて手前の列より先。絵も列の順に並ぶ
      const back = before.columns.map((column) => column.y > EPS);
      const n = before.columns.length;
      const leftToRight = before.columns.toSorted((a, b) => a.x - b.x);
      const alternate = leftToRight.map((column) => column.y > EPS);
      const expectedAlternate = leftToRight.map((_, j) => n > 3 && j % 2 === 0);
      // 列ごとの最初の絵の番号（前の列までの絵の数の合計）
      const perColumn = partsPerColumn(before);
      const firstParts: number[] = [];
      for (const [i] of perColumn.entries()) firstParts.push(i === 0 ? 0 : firstParts[i - 1]! + perColumn[i - 1]!);
      const columnOrder = before.columns.map(
        (column, i) => column.key === `${column.teamId}:${before.chips[firstParts[i]!]?.key ?? "-"}`,
      );
      const teamOrder = leftToRight.map((column) => column.team);
      return (
        differs("before", "先頭のチーム", before.lead, expected.lead) ??
        differs("before", "散らすもの", hasLoose, expected.hasLoose) ??
        differs("after", "散らすもの", shrunk, [], "置き足したら散らすものが減った") ??
        differs("before", "名前", duplicates, []) ??
        differs(
          "before",
          "描く順",
          !back.includes(false) || back.lastIndexOf(true) < back.indexOf(false),
          true,
          "手前の列のあとに奥の列を描く",
        ) ??
        differs("before", "描く順", alternate, expectedAlternate, "奥と手前の互い違いが違う") ??
        differs("before", "描く順", columnOrder.every(Boolean), true, "列と絵の並びが合わない") ??
        differs(
          "before",
          "描く順",
          teamOrder,
          teamOrder.toSorted((a, b) => a - b),
          "列が左からチームの並び順でない",
        ) ??
        pass
      );
    },
    calibrations: [
      {
        name: "同じ額で並んでも先頭を出す",
        law: "先頭のチーム",
        history: { constructed: "4列から互い違い" },
        corrupt: (trace) =>
          trace.map((each) =>
            each.checkpoint === "before" ? { ...each, value: { ...(each.value as PileLayout), lead: 0 } } : each,
          ),
      },
      {
        name: "1000 になっても散らさない",
        law: "散らすもの",
        history: { constructed: "足もとに散らす" },
        corrupt: (trace) =>
          trace.map((each) =>
            each.checkpoint === "before" ? { ...each, value: { ...(each.value as PileLayout), loose: [] } } : each,
          ),
      },
    ],
  }),
);
