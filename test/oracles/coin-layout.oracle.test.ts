/**
 * 結果の画面とトップに飾る金貨の山の置き方（`layoutHoard`）のオラクル。決まった文字列（seed）と大きさ（level）から返る置き方が、
 * 端から決まった幅と高さに収まり、大きいほど高く多く、同じ入力ではいつも同じになることを確かめる。
 * 持ち主は `src/client/coin-layout.ts`（入口は layoutHoard）。
 *
 * ```ts
 * layoutHoard(seed, 0) // → { items: [], height: 0 }
 * layoutHoard(seed, level) // → どの物も端から金貨 6 枚分の幅、5 枚分の高さに収まる
 * layoutHoard(seed, level + 1) // → いちばん高い柱がより高く、置く物がより多い（level が 1〜HOARD_MAX - 1 のとき）
 * layoutHoard(seed, HOARD_MAX + 3) // → layoutHoard(seed, HOARD_MAX) と同じ
 * layoutHoard(seed, level).items // → 奥（z が大きい）から並ぶ。チップはカードの山（layoutPile）の同じ額面の絵と同じ形と積み方
 * ```
 *
 * 間違えやすいのは、揺らぎを入れたまま「大きいほど高い」を守ることだ。柱の高さには ±15% の揺らぎがあり、大きさを1つ
 * 上げても揺らぎ次第で低くなりうる。そこで、seed を固定したまま大きさだけを変えて比べる（揺らぎは seed と物の名前で決まる）。
 *
 * 動く部分は2つある。大きさ（1〜HOARD_MAX に丸め、柱の本数、散らばりの数、手前のチップの山を決める）と、揺らぎ（seed と
 * 物の名前から noise で決める）。
 *
 * 法則（coin-layout.ts の冒頭の説明 1〜4 と、styles の .hoard の大きさから）:
 * - 空: level が 0 以下なら何も置かず、高さは 0。
 * - 収まる: どの level でも、どの物も x が 0 以上、x + 0.5 が 6 以下、height が 5 以下。height はどの柱の上の端
 *   （y + pillarHeight(n)）とチップの上の端（y + h）より低くない。
 * - 大きいほど: level が 1〜HOARD_MAX - 1 のとき、level + 1 の山は、いちばん高い柱がより高く、置く物がより多い。
 *   HOARD_MAX を超える level は HOARD_MAX と同じ置き方。
 * - 同じ入力: 同じ seed と level なら、いつも同じ置き方。
 * - 柱と散らばりとチップ: どの物も名前と種類と数が決まった形。端に傾かない柱が2〜3本、その内側に傾いた低い山、
 *   寝た金貨と立てかけた金貨、手前（いちばん小さい z）にチップの山（level 1 で 0、HOARD_MAX で 2、level が上がって減らない）。
 *   大きいほど、傾いた山がより内側まで散らばる。
 * - 描く順と形: items は z の大きい順（奥から）。手前のチップは、カードの山（layoutPile）に同じ額面を1枚置いたときの絵と
 *   同じ w と h で、縁の厚み（カードの山で1段上がる高さ）ずつずらして積む。
 *
 * オラクルの見方: モデルは level から空かどうかと上限だけを出し、ほかは不等式と、level を変えた2つの呼び出しの関係で判定する。
 *
 * 限界: 柱の高さと位置の揺らぎ、傾いた山と金貨とチップの数、散らばりの位置、傾きの向きと幅、チップの額面が変わる
 * 大きさは、数値の決めごとで判定しない。説明 1 の「奥の柱ほど高い」は揺らぎと
 * 両立しないことがあり、ここでは法則にしていない。seed は fast-check の文字列（UTF-16 の単位）で、level は整数だけ。
 */
import { guarded } from "./crash";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import * as fc from "fast-check";
import type { PileLayout } from "../../src/client/chip-layout";
import type { Hoard } from "../../src/client/coin-layout";

/** 端から置いてよい幅と高さ（金貨の直径が単位）。360px の画面で両側に置いても横にはみ出さない大きさ。 */
const WIDTH = 6;
const HEIGHT = 5;
const EPS = 1e-9;
/** 山の大きさの上限（設計の数。最終結果は順位から 1〜5 を渡す）。 */
const HOARD_MAX = 5;
/** n 枚の柱の上の端の高さ（金貨の直径が単位）。金貨の絵は幅 96px、上の面の楕円 40px、1枚の厚み 10px（src/assets の coin-tilt、coin-edge）。 */
const pillarTop = (n: number) => (40 + n * 10) / 96;
/** 置く物の種類（説明 1〜3）。 */
const KINDS: ReadonlySet<string> = new Set(["pillar", "coin", "chip"]);
/** 計算の量の法則（work bound）: 同じ入力で、本物より多く計算しない（終わらない繰り返しを待たずに断る）。 */
const WORK = { ratio: 1 };
/** 本物の置き方。読み込みで投げた例外も観察にするため、駆動の中で読み込む。チップの形はカードの山の置き方から取る。 */
const production = async () => import("../../src/client/coin-layout");
const pile = async () => import("../../src/client/chip-layout");

// ---- Arrange: 履歴の文法 ----

type History = { seed: string; level: number };
const arbitrary = fc.record({ seed: fc.string({ maxLength: 12 }), level: fc.integer({ min: -2, max: HOARD_MAX + 3 }) });
const constructed = [
  { name: "大きさ 0", enters: ["空"], build: (base: History): History => ({ ...base, level: 0 }) },
  { name: "いちばん小さい山", enters: ["山"], build: (base: History): History => ({ ...base, level: 1 }) },
  { name: "いちばん大きい山", enters: ["上限"], build: (base: History): History => ({ ...base, level: HOARD_MAX }) },
  {
    name: "上限を超える",
    enters: ["上限を超える"],
    build: (base: History): History => ({ ...base, level: HOARD_MAX + 2 }),
  },
];
const histories = {
  arbitrary,
  runs: 100,
  fixedSeeds: [20_261_206],
  constructed,
  states: ["空", "山", "上限", "上限を超える"],
};
const reachedOf = ({ level }: History) => [
  level <= 0 ? "空" : level < HOARD_MAX ? "山" : level === HOARD_MAX ? "上限" : "上限を超える",
];

// ---- Act: 本物の layoutHoard に通す ----

async function driver({ seed, level }: History, observe: (checkpoint: string, value: unknown) => void) {
  const { layoutHoard } = await production();
  const { layoutPile } = await pile();
  observe("hoard", layoutHoard(seed, level));
  observe("again", layoutHoard(seed, level));
  observe("larger", layoutHoard(seed, level + 1));
  observe("max", layoutHoard(seed, HOARD_MAX));
  // 比べるもの: カードの山に、1チームが同じ額面を1枚置いたときの絵
  observe(
    "pile",
    Object.fromEntries(
      [100, 500].map((denom) => [
        denom,
        layoutPile([{ opId: "x", teamId: "t1", amount: denom, pending: false }], ["t1"]),
      ]),
    ),
  );
}
const valueOf = (trace: readonly Observation[], checkpoint: string) =>
  trace.find((each) => each.checkpoint === checkpoint)!.value as Hoard;

const tallest = ({ items }: Hoard) =>
  Math.max(0, ...items.map((item) => (item.kind === "pillar" ? pillarTop(item.n) : 0)));

/** 傾いた山（傾きのある柱）のいちばん内側の x。散らばりの広さ（説明 4）。 */
const reach = ({ items }: Hoard) =>
  Math.max(-Infinity, ...items.map((item) => (item.kind === "pillar" && item.rotation !== 0 ? item.x : -Infinity)));

const law = (statement: string) => ({
  statement,
  authority: "src/client/coin-layout.ts の冒頭の説明 1〜4、styles の .hoard（両側に置いて 360px に収まる大きさ）",
  limits:
    "柱の高さと位置の揺らぎ、傾いた山と金貨とチップの数、散らばりの位置、傾きの向きと幅、チップの額面が変わる大きさは判定しない。「奥の柱ほど高い」は法則にしていない。",
});

// ---- Assert ----

oracleProperty(
  guarded({
    id: "coin-layout: 空と収まる",
    law: law(
      "level が 0 以下なら何も置かず高さは 0。どの level でも、どの物も x が 0 以上、x + 0.5 が 6 以下で、height は 5 以下、どの柱とチップの上の端より低くない。",
    ),
    owns: ["src/client/coin-layout.ts"],
    work: WORK,
    histories,
    model: ({ level }) => ({ empty: level <= 0 }),
    driver,
    reached: (history) => reachedOf(history),
    check: (_history, trace, expected) => {
      const hoard = valueOf(trace, "hoard");
      if (expected.empty) return differs("hoard", "空", hoard, { items: [], height: 0 }) ?? pass;
      const outside = hoard.items.filter((item) => item.x < -EPS || item.x + 0.5 > WIDTH + EPS);
      const tops = hoard.items.map((item) =>
        item.kind === "pillar" ? item.y + pillarTop(item.n) : item.kind === "chip" ? item.y + item.h : item.y,
      );
      return (
        differs("hoard", "空", hoard.items.length > 0, true, "大きさが 1 以上なのに何も置かない") ??
        differs("hoard", "収まる", outside, []) ??
        differs("hoard", "収まる", hoard.height <= HEIGHT + EPS, true, `高さ ${hoard.height}`) ??
        differs(
          "hoard",
          "収まる",
          tops.filter((top) => top > hoard.height + 0.001),
          [],
          "高さより上にはみ出す物がある",
        ) ??
        pass
      );
    },
    calibrations: [
      {
        name: "高さを1枚分低く返す",
        law: "収まる",
        history: { constructed: "いちばん大きい山" },
        corrupt: (trace) =>
          trace.map((each) =>
            each.checkpoint === "hoard"
              ? { ...each, value: { ...(each.value as Hoard), height: (each.value as Hoard).height - 0.2 } }
              : each,
          ),
      },
      {
        name: "大きさ 0 で金貨を1枚置く",
        law: "空",
        history: { constructed: "大きさ 0" },
        corrupt: (trace) =>
          trace.map((each) =>
            each.checkpoint === "hoard"
              ? { ...each, value: { items: [{ key: "c0", kind: "coin", x: 1, y: 0, z: 0, rotation: 0 }], height: 1 } }
              : each,
          ),
      },
    ],
  }),
);

oracleProperty(
  guarded({
    id: "coin-layout: 大きいほど高く多い",
    law: law(
      "level が 1〜HOARD_MAX - 1 なら、同じ seed で level + 1 の山はいちばん高い柱がより高く、置く物がより多く、傾いた山がより内側まで散らばる（傾いた山の x の最大がより大きい）。HOARD_MAX を超える level は HOARD_MAX と同じ置き方。同じ seed と level ならいつも同じ置き方。",
    ),
    owns: ["src/client/coin-layout.ts"],
    work: WORK,
    histories,
    model: ({ level }) => ({ grows: level >= 1 && level < HOARD_MAX, capped: level >= HOARD_MAX }),
    driver,
    reached: (history) => reachedOf(history),
    check: (_history, trace, expected) => {
      const hoard = valueOf(trace, "hoard");
      const larger = valueOf(trace, "larger");
      return (
        differs("again", "同じ入力", valueOf(trace, "again"), hoard) ??
        (expected.capped ? differs("hoard", "上限", hoard, valueOf(trace, "max")) : undefined) ??
        (expected.grows
          ? (differs("larger", "大きいほど", tallest(larger) > tallest(hoard), true, "柱が高くならない") ??
            differs("larger", "大きいほど", larger.items.length > hoard.items.length, true, "置く物が増えない") ??
            differs("larger", "大きいほど", reach(larger) > reach(hoard), true, "散らばりが広がらない"))
          : undefined) ??
        pass
      );
    },
    calibrations: [
      {
        name: "1つ大きくしても柱が同じ高さ",
        law: "大きいほど",
        history: { constructed: "いちばん小さい山" },
        corrupt: (trace) =>
          trace.map((each) => (each.checkpoint === "larger" ? { ...each, value: trace[0]!.value } : each)),
      },
      {
        name: "上限を超えると置き方が変わる",
        law: "上限",
        history: { constructed: "上限を超える" },
        corrupt: (trace) =>
          trace.map((each) => (each.checkpoint === "max" ? { ...each, value: { items: [], height: 0 } } : each)),
      },
    ],
  }),
);

oracleProperty(
  guarded({
    id: "coin-layout: 描く順とチップの形",
    law: law(
      "items は z の大きい順（奥から）に並ぶ。手前のチップは、カードの山（layoutPile）に1チームが同じ額面を1枚置いたときの絵と同じ w と h で、同じ奥行き（z）の1つの山の中では、カードの山で1段上がる高さずつ上にずらして積む。",
    ),
    owns: ["src/client/coin-layout.ts"],
    work: WORK,
    histories,
    model: () => "ordered" as const,
    driver,
    reached: (history) => reachedOf(history),
    check: (_history, trace) => {
      const { items } = valueOf(trace, "hoard");
      const piles = trace.find((each) => each.checkpoint === "pile")!.value as Record<number, PileLayout>;
      const unordered = items.flatMap((item, i) => (i > 0 && item.z > items[i - 1]!.z ? [item.key] : []));
      const chips = items.flatMap((item) => (item.kind === "chip" ? [item] : []));
      const shapeOf = (denom: number) => {
        const parts = piles[denom]?.chips ?? [];
        return { w: parts[0]?.w, h: parts[0]?.h, step: (parts[1]?.y ?? Number.NaN) - (parts[0]?.y ?? Number.NaN) };
      };
      const misshaped = chips.flatMap((chip) => {
        const shape = shapeOf(chip.denom);
        return chip.w !== shape.w || chip.h !== shape.h ? [chip.key] : [];
      });
      // 同じ奥行きのチップを1つの山として、下から順に1段ずつの高さを比べる
      const stacks = Map.groupBy(chips, (chip) => chip.z);
      const misstacked = [...stacks.values()].flatMap((stack) =>
        stack
          .toSorted((a, b) => a.y - b.y)
          .flatMap((chip, i, sorted) =>
            i > 0 && Math.abs(chip.y - sorted[i - 1]!.y - shapeOf(chip.denom).step) > 0.0015 ? [chip.key] : [],
          ),
      );
      return (
        differs("hoard", "描く順", unordered, []) ??
        differs("hoard", "形", misshaped, []) ??
        differs("hoard", "形", misstacked, [], "チップの山の1段の高さがカードの山と違う") ??
        pass
      );
    },
    calibrations: [
      {
        name: "手前から描く",
        law: "描く順",
        history: { constructed: "いちばん大きい山" },
        corrupt: (trace) =>
          trace.map((each) =>
            each.checkpoint === "hoard"
              ? { ...each, value: { ...(each.value as Hoard), items: (each.value as Hoard).items.toReversed() } }
              : each,
          ),
      },
    ],
  }),
);

oracleProperty(
  guarded({
    id: "coin-layout: 柱と散らばりとチップ",
    law: law(
      "どの物も、名前は空でなく重ならず、種類は柱か金貨かチップで、x、y、z、傾きは有限の数、柱の枚数は1以上の整数。端には傾かない柱が2〜3本立つ。その内側（どの柱より x が大きい所）に、傾いた低い山（いちばん高い柱より上の端が低い）が1つ以上ある。寝た金貨と立てかけた金貨（face）がどちらもある。チップは手前（どの金貨と柱より z が小さい）に、z ごとに1つの山として積み、山の数は level 1 で 0、HOARD_MAX で 2 で、level が上がって減らない。",
    ),
    owns: ["src/client/coin-layout.ts"],
    work: WORK,
    histories,
    model: ({ level }) => ({
      empty: level <= 0,
      stacks: level === 1 ? 0 : level >= HOARD_MAX ? 2 : null,
      grows: level >= 1 && level < HOARD_MAX,
    }),
    driver,
    reached: (history) => reachedOf(history),
    check: (_history, trace, expected) => {
      const hoard = valueOf(trace, "hoard");
      if (expected.empty) return pass;
      const { items } = hoard;
      const keys = items.map((item) => item.key);
      const broken = (item: (typeof items)[number]) =>
        typeof item.key !== "string" ||
        item.key === "" ||
        !KINDS.has(item.kind) ||
        ![item.x, item.y, item.z, item.rotation].every((value) => Number.isFinite(value)) ||
        (item.kind === "pillar" && !(Number.isInteger(item.n) && item.n >= 1));
      // 壊した置き場所（corrupt）では key がないことがある
      // oxlint-disable-next-line typescript/no-unnecessary-condition
      const malformed = items.filter((item) => broken(item)).map((item) => item.key ?? "（名前なし）");
      const standing = items.filter((item) => item.kind === "pillar" && item.rotation === 0);
      const tilted = items.filter((item) => item.kind === "pillar" && item.rotation !== 0);
      const coins = items.flatMap((item) => (item.kind === "coin" ? [item] : []));
      const chips = items.filter((item) => item.kind === "chip");
      const behind = items.filter((item) => item.kind !== "chip");
      const edge = Math.max(...standing.map((item) => item.x));
      const top = (item: Hoard["items"][number]) => item.y + (item.kind === "pillar" ? pillarTop(item.n) : 0);
      const highest = Math.max(...standing.map((item) => top(item)));
      const stacksOf = (layout: Hoard) =>
        new Set(layout.items.flatMap((item) => (item.kind === "chip" ? [item.z] : []))).size;
      return (
        differs("hoard", "物の形", malformed, []) ??
        differs("hoard", "物の形", new Set(keys).size, keys.length, "名前が重なる") ??
        differs(
          "hoard",
          "端の柱",
          standing.length >= 2 && standing.length <= 3,
          true,
          `傾かない柱が ${standing.length} 本`,
        ) ??
        differs("hoard", "傾いた山", tilted.length > 0, true, "傾いた山がない") ??
        differs(
          "hoard",
          "傾いた山",
          tilted.flatMap((item) => (item.x > edge && top(item) < highest ? [] : [item.key])),
          [],
          "柱の内側の低い山でない",
        ) ??
        differs(
          "hoard",
          "散らばった金貨",
          [coins.some((coin) => coin.face === true), coins.some((coin) => !coin.face)],
          [true, true],
          "寝た金貨と立てかけた金貨の両方がない",
        ) ??
        differs(
          "hoard",
          "手前のチップ",
          chips.flatMap((chip) => (behind.every((item) => chip.z < item.z) ? [] : [chip.key])),
          [],
          "金貨や柱より奥にチップがある",
        ) ??
        (expected.stacks === null ? undefined : differs("hoard", "手前のチップ", stacksOf(hoard), expected.stacks)) ??
        (expected.grows
          ? differs(
              "larger",
              "手前のチップ",
              stacksOf(valueOf(trace, "larger")) >= stacksOf(hoard),
              true,
              "大きくしたらチップの山が減った",
            )
          : undefined) ??
        pass
      );
    },
    calibrations: [
      {
        name: "柱を全部傾ける",
        law: "端の柱",
        history: { constructed: "いちばん大きい山" },
        corrupt: (trace) =>
          trace.map((each) =>
            each.checkpoint === "hoard"
              ? {
                  ...each,
                  value: {
                    ...(each.value as Hoard),
                    items: (each.value as Hoard).items.map((item) =>
                      item.kind === "pillar" ? { ...item, rotation: 10 } : item,
                    ),
                  },
                }
              : each,
          ),
      },
      {
        name: "いちばん大きい山にチップを積まない",
        law: "手前のチップ",
        history: { constructed: "いちばん大きい山" },
        corrupt: (trace) =>
          trace.map((each) =>
            each.checkpoint === "hoard"
              ? {
                  ...each,
                  value: {
                    ...(each.value as Hoard),
                    items: (each.value as Hoard).items.filter((item) => item.kind !== "chip"),
                  },
                }
              : each,
          ),
      },
      {
        name: "名前のない金貨",
        law: "物の形",
        history: { constructed: "いちばん小さい山" },
        corrupt: (trace) =>
          trace.map((each) =>
            each.checkpoint === "hoard"
              ? {
                  ...each,
                  value: {
                    ...(each.value as Hoard),
                    items: (each.value as Hoard).items.map((item) =>
                      item.kind === "coin" ? { ...item, key: "" } : item,
                    ),
                  },
                }
              : each,
          ),
      },
    ],
  }),
);
