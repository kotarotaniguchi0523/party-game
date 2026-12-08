/**
 * 結果の画面の下の受け皿に払い出す金貨の置き方と注ぐ順（`layoutSpill`）のオラクル。決まった文字列（seed）と大きさ（level）から
 * 返る置き方が、360px の画面の受け皿に収まり、払い出し口に近い柱から順に注ぎ、大きいほど多く高く長くなることを確かめる。
 * 持ち主は `src/client/spill-layout.ts`（入口は layoutSpill と、CoinSpill が styles に渡す COIN_DROP と COIN_FALL）。
 *
 * ```ts
 * layoutSpill(seed, 0) // → { items: [], height: 0, seconds: 0 }
 * layoutSpill(seed, level) // → どの物も真ん中から金貨 5.6 枚分の幅に収まり、高さは 4 枚分、注ぎ終わりは 4 秒まで
 * layoutSpill(seed, level).items // → 奥の列の柱、手前の列の柱、寝た金貨の順。柱は払い出し口に近い順に 0.14 秒ずつ遅れて注ぐ
 * layoutSpill(seed, level + 1) // → 物も金貨も多く、山が高く、注ぎ終わるまで長い（level が 1〜HOARD_MAX - 1 のとき）
 * layoutSpill(seed, HOARD_MAX + 2) // → layoutSpill(seed, HOARD_MAX) と同じ
 * ```
 *
 * 間違えやすいのは、注ぎ終わり（seconds）を最後に注ぎ始める柱で決めることだ。最後に注ぎ始めるのは端の低い柱で、真ん中の
 * 高い柱のほうが積むのに長くかかるので、先に注ぎ始めた柱のほうが後に積み終わることがある。注ぎ終わりは、どの柱についても
 * 「注ぎ始め + 1枚目が落ちる 0.3 秒 + 積む長さ」のいちばん遅いもので、寝た金貨はどれもそれより前に止まっている。
 *
 * 動く部分は3つある。列（大きさ s から、手前に 2s + 1 本、その間の奥に 2s - 2 本の柱の場所が決まる）、注ぐ順（払い出し口
 * から柱の場所までの近さで決まる、注ぎ始めの時刻）、揺らぎ（seed と物の名前から決まる、柱の枚数と横のずれ、寝た金貨の
 * 場所と傾き）。
 *
 * 法則（spill-layout.ts の冒頭の説明 1〜4 と、docs/screens.md の金貨の受け皿、styles の .spill の大きさから）:
 * - 空と収まる: level が 0 以下なら何も置かない。どの level でも、どの物も |x| + 0.5 が 5.6 以下、高さは 4 以下で、
 *   いちばん高い柱の上の端と同じ。注ぎ終わりは 4 秒以下で、いちばん早い柱の注ぎ始めは 0 秒。
 * - 大きいほど: level が 1〜HOARD_MAX - 1 なら、level + 1 の受け皿は物も柱の金貨の合計も多く、山が高く、注ぎ終わりが遅い。
 *   HOARD_MAX を超える level は HOARD_MAX と同じ。同じ入力ならいつも同じ。
 * - 列と数: 柱の場所と数、枚数の幅、寝た金貨の数と場所と傾きの幅、描く順が説明 1、2、4 のとおり。名前は重ならない。
 *   寝た金貨の傾きは、横の場所とも奥行きとも別の揺らぎから取る。
 * - 注ぐ順: 柱は払い出し口に近い順（同じ近さなら左から）に k 番目が 0.14k 秒に注ぎ始め、1枚 0.035 秒で積み、落とす数は
 *   積む長さを 0.3 秒で割って切り上げたもの。寝た金貨は i 枚目が「最後の柱の注ぎ始め × i ÷ 枚数」秒に落ち始め、
 *   どれも 0.5 秒で止まって、注ぎ終わりより前に止まる。注ぎ終わりは上のとおり。
 *
 * オラクルの見方: モデルは level から、空かどうか、列の場所、注ぐ順の番号、数と幅を出す（本物の数式は読まない）。揺らぎで
 * 決まる値（柱の枚数）は、その幅と、枚数から決まる関係（積む長さ、落とす数、山の高さ、注ぎ終わり）で判定する。柱は、
 * 揺らぎを除いた場所（x を 0.5 の刻みに丸めたもの）でモデルの列と突き合わせる。
 *
 * 限界: 揺らぎの分布（幅の中でどう散るか、両端まで届くか）と、柱の枚数と横のずれを同じ名前の揺らぎのどちらの値から
 * 取るかは、本物の noise を読まずには判定できないので test/spill-layout.test.ts で確かめる。seed は fast-check の文字列（UTF-16 の単位）で、level は整数だけ。
 */
import { guarded } from "./crash";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import type { Observation } from "@tanstack/oracles";
import * as fc from "fast-check";
import type { Spill, SpillItem } from "../../src/client/spill-layout";

/** 受け皿の大きさ（金貨の直径が単位）と、注ぎ終わるまでの上限（秒）。360px の画面で横にはみ出さず、結果を待たせない。 */
const HALF_WIDTH = 5.6;
const HEIGHT = 4;
const SECONDS = 4;
/** 山の大きさの上限（設計の数。結果の画面は当たりの大きさや順位から 1〜5 を渡す）。 */
const HOARD_MAX = 5;
/** 説明 1〜4 の数: 奥の列の高さ、柱の注ぎ始めの間と1枚を積む長さ、柱の1枚が落ちる長さ、寝た金貨が落ちて止まる長さ。 */
const BACK_Y = 0.32;
const STAGGER = 0.14;
const PER_COIN = 0.035;
const COIN_FALL = 0.3;
const COIN_DROP = 0.5;
/** n 枚の柱の上の端の高さ。金貨の絵は幅 96px、上の面の楕円 40px、1枚の厚み 10px（src/assets の coin-tilt、coin-edge）。 */
const pillarTop = (n: number) => (40 + n * 10) / 96;
/** 置き場所と時刻は小数3桁に丸めて返す。 */
const round3 = (value: number) => Math.round(value * 1000) / 1000;
const ROUNDED = 0.0005 + 1e-9;
/** 計算の量の法則（work bound）: 同じ入力で、本物より多く計算しない。 */
const WORK = { ratio: 1 };
/** 本物の置き方。読み込みで投げた例外も観察にするため、駆動の中で読み込む。 */
const production = async () => import("../../src/client/spill-layout");

// ---- Arrange: 履歴の文法 ----

type History = { seed: string; level: number };
// level は空（0 以下）、1〜HOARD_MAX、上限を超える値をまたぐ。seed は揺らぎを変える
const arbitrary = fc.record({ seed: fc.string({ maxLength: 12 }), level: fc.integer({ min: -2, max: HOARD_MAX + 3 }) });
const constructed = [
  { name: "大きさ 0", enters: ["空"], build: (base: History): History => ({ ...base, level: 0 }) },
  // 奥の列がない（2 × 1 - 2 = 0 本）いちばん小さい受け皿
  { name: "いちばん小さい受け皿", enters: ["受け皿"], build: (base: History): History => ({ ...base, level: 1 }) },
  {
    name: "いちばん大きい受け皿",
    enters: ["上限"],
    build: (base: History): History => ({ ...base, level: HOARD_MAX }),
  },
  {
    name: "上限を超える",
    enters: ["上限を超える"],
    build: (base: History): History => ({ ...base, level: HOARD_MAX + 2 }),
  },
  // 大きいほどの境目（HOARD_MAX - 1 と HOARD_MAX を比べる）
  {
    name: "上限の1つ手前",
    enters: ["受け皿"],
    build: (base: History): History => ({ ...base, level: HOARD_MAX - 1 }),
  },
];
const histories = {
  arbitrary,
  runs: 100,
  fixedSeeds: [20_261_208],
  constructed,
  states: ["空", "受け皿", "上限", "上限を超える"],
};
const reachedOf = ({ level }: History) => [
  level <= 0 ? "空" : level < HOARD_MAX ? "受け皿" : level === HOARD_MAX ? "上限" : "上限を超える",
];

// ---- モデル: level から、列の場所、注ぐ順、数と幅を出す ----

/** 柱の場所。`slot` は受け皿の真ん中から右への揺らぎのない x、`y` は床からの高さ。 */
type Slot = { slot: number; y: number };
type Model = {
  empty: boolean;
  size: number;
  /** 描く順の柱（奥の列を左から、次に手前の列を左から）。`start` は注ぎ始めの順番（0 から）。 */
  pillars: (Slot & { start: number; low: number; high: number })[];
  coins: number;
  /** 寝た金貨の i 枚目が落ち始める時刻。 */
  coinAt: number[];
};

function model({ level }: History): Model {
  if (level <= 0) return { empty: true, size: 0, pillars: [], coins: 0, coinAt: [] };
  const size = Math.min(HOARD_MAX, level);
  // 説明 1: 手前の列は真ん中から 1 ずつ、奥の列はその間に少し高く
  const back = Array.from({ length: 2 * size - 2 }, (_, i): Slot => ({ slot: i - size + 1.5, y: BACK_Y }));
  const front = Array.from({ length: 2 * size + 1 }, (_, i): Slot => ({ slot: i - size, y: 0 }));
  const slots = [...back, ...front];
  // 説明 3: 払い出し口（真ん中）に近い順。同じ近さなら左から
  const order = slots.toSorted((a, b) => Math.abs(a.slot) - Math.abs(b.slot) || a.slot - b.slot);
  // 説明 2: 真ん中から 1 離れるごとに 6% 減らし、±20% 揺らす
  const base = 4 + size * 4;
  const pillars = slots.map((place) => {
    const mid = base * (1 - Math.abs(place.slot) * 0.06);
    return { ...place, start: order.indexOf(place), low: Math.round(mid * 0.8), high: Math.round(mid * 1.2) };
  });
  // 説明 4: 柱を注ぎ始めるあいだに、間を空けずに1枚ずつ
  const coins = 2 + size * 2;
  const last = (slots.length - 1) * STAGGER;
  return { empty: false, size, pillars, coins, coinAt: Array.from({ length: coins }, (_, i) => (i / coins) * last) };
}

// ---- Act: 本物の layoutSpill に通す ----

async function driver({ seed, level }: History, observe: (checkpoint: string, value: unknown) => void) {
  const spill = await production();
  observe("spill", spill.layoutSpill(seed, level));
  observe("again", spill.layoutSpill(seed, level));
  observe("larger", spill.layoutSpill(seed, level + 1));
  observe("max", spill.layoutSpill(seed, HOARD_MAX));
  // styles の .spill-coin と .spill-pillar は、CoinSpill が渡すこの長さで動かす
  observe("durations", { drop: spill.COIN_DROP, fall: spill.COIN_FALL });
}
const valueOf = (trace: readonly Observation[], checkpoint: string) =>
  trace.find((each) => each.checkpoint === checkpoint)!.value as Spill;

type Pillar = Extract<SpillItem, { kind: "pillar" }>;
type Coin = Extract<SpillItem, { kind: "coin" }>;
const pillarsOf = ({ items }: Spill) => items.filter((item): item is Pillar => item.kind === "pillar");
const coinsOf = ({ items }: Spill) => items.filter((item): item is Coin => item.kind === "coin");
const totalCoins = (spill: Spill) => pillarsOf(spill).reduce((sum, item) => sum + item.n, 0);
/** 揺らぎ（±0.04）を除いた柱の場所。0.5 の刻みに丸めると戻る（-0 は 0 にする）。 */
const slotOf = (item: SpillItem) => Math.round(item.x * 2) / 2 + 0;
/** `value` が [low, high] に収まらなければ、名前を返す。 */
const outsideOf = (key: string, value: number, low: number, high: number) =>
  value >= low - ROUNDED && value <= high + ROUNDED ? [] : [`${key}: ${value}`];
/** 1つの観察の、ある値をすり替えた trace（較正）。 */
const corrupt = (checkpoint: string, change: (spill: Spill) => Spill) => (trace: readonly Observation[]) =>
  trace.map((each) => (each.checkpoint === checkpoint ? { ...each, value: change(each.value as Spill) } : each));

/** 幅 [low, high] の中で value がいる割合（0〜1）。 */
const share = (value: number, low: number, high: number) => (value - low) / (high - low);
/**
 * 寝た金貨の傾きを、横の場所か奥行きと同じ揺らぎから取っていれば、その名前を返す（どの金貨も、幅の中の割合が傾きと同じ）。
 * 割合の差は丸め（奥行きは 0.1 の幅で小数3桁）の分だけ許す。別の揺らぎなら、4枚以上がそろって重なることはまずない。
 */
const sharedNoise = (coins: readonly Coin[], size: number) => {
  const tilts = coins.map((coin) => share(coin.rotation, -18, 18));
  const same = (place: (coin: Coin) => number) => coins.every((coin, i) => Math.abs(tilts[i]! - place(coin)) < 0.006);
  return [
    ...(same((coin) => share(coin.x, -size, size)) ? ["横の場所"] : []),
    ...(same((coin) => share(coin.y, -0.12, -0.02)) ? ["奥行き"] : []),
  ];
};

const law = (statement: string) => ({
  statement,
  authority:
    "src/client/spill-layout.ts の冒頭の説明 1〜4、docs/screens.md の金貨の受け皿、styles の .spill（360px に収まる大きさ）",
  limits:
    "揺らぎの分布（幅の中でどう散るか、両端まで届くか）と、柱の枚数と横のずれを同じ名前の揺らぎのどちらの値から取るか（どちらも一様なので、本物の noise を読まずには区別できない）は判定しない（test/spill-layout.test.ts）。",
});

// ---- Assert ----

oracleProperty(
  guarded({
    id: "spill-layout: 空と収まる",
    law: law(
      "level が 0 以下なら何も置かず、高さも注ぎ終わりも 0。どの level でも、どの物も |x| + 0.5 が 5.6 以下、高さは 4 以下でいちばん高い柱の上の端（y + 柱の高さ）を小数3桁に丸めたもの、注ぎ終わりは 4 秒以下で、いちばん早い柱の注ぎ始めは 0 秒。",
    ),
    owns: ["src/client/spill-layout.ts"],
    work: WORK,
    histories,
    model,
    driver,
    reached: (history) => reachedOf(history),
    check: (_history, trace, expected) => {
      const spill = valueOf(trace, "spill");
      if (expected.empty) return differs("spill", "空", spill, { items: [], height: 0, seconds: 0 }) ?? pass;
      const outside = spill.items.flatMap((item) => outsideOf(item.key, Math.abs(item.x) + 0.5, 0, HALF_WIDTH));
      const top = round3(Math.max(...pillarsOf(spill).map((item) => item.y + pillarTop(item.n))));
      return (
        differs("spill", "収まる", outside, []) ??
        differs("spill", "収まる", spill.height <= HEIGHT, true, `高さ ${spill.height}`) ??
        differs("spill", "収まる", spill.height, top, "山の高さがいちばん高い柱の上の端でない") ??
        differs("spill", "収まる", spill.seconds <= SECONDS, true, `注ぎ終わり ${spill.seconds}`) ??
        differs("spill", "収まる", Math.min(...pillarsOf(spill).map((item) => item.at)), 0, "0 秒に注ぎ始めない") ??
        pass
      );
    },
    calibrations: [
      {
        name: "高さを1枚分低く返す",
        law: "収まる",
        history: { constructed: "いちばん大きい受け皿" },
        corrupt: corrupt("spill", (spill) => ({ ...spill, height: round3(spill.height - 10 / 96) })),
      },
      {
        name: "端の柱を受け皿の外へ出す",
        law: "収まる",
        history: { constructed: "いちばん大きい受け皿" },
        corrupt: corrupt("spill", (spill) => ({
          ...spill,
          items: spill.items.map((item) =>
            item.kind === "pillar" && item.x > 4.5 ? { ...item, x: item.x + 1 } : item,
          ),
        })),
      },
      {
        name: "柱を 0.14 秒遅れて注ぎ始める",
        law: "収まる",
        history: { constructed: "いちばん小さい受け皿" },
        corrupt: corrupt("spill", (spill) => ({
          ...spill,
          items: spill.items.map((item) => (item.kind === "pillar" ? { ...item, at: round3(item.at + 0.14) } : item)),
        })),
      },
      {
        name: "大きさ 0 で寝た金貨を1枚置く",
        law: "空",
        history: { constructed: "大きさ 0" },
        corrupt: corrupt("spill", () => ({
          items: [{ key: "c0", kind: "coin", x: 0, y: -0.1, rotation: 0, at: 0 }],
          height: 0,
          seconds: 0.5,
        })),
      },
    ],
  }),
);

oracleProperty(
  guarded({
    id: "spill-layout: 大きいほど",
    law: law(
      "level が 1〜HOARD_MAX - 1 なら、同じ seed で level + 1 の受け皿は物の数も柱の金貨の合計も多く、高さも注ぎ終わりも大きい。HOARD_MAX を超える level は HOARD_MAX と同じ置き方。同じ seed と level ならいつも同じ置き方。",
    ),
    owns: ["src/client/spill-layout.ts"],
    work: WORK,
    histories,
    model: ({ level }) => ({ grows: level >= 1 && level < HOARD_MAX, capped: level >= HOARD_MAX }),
    driver,
    reached: (history) => reachedOf(history),
    check: (_history, trace, expected) => {
      const spill = valueOf(trace, "spill");
      const larger = valueOf(trace, "larger");
      return (
        differs("again", "同じ入力", valueOf(trace, "again"), spill) ??
        (expected.capped ? differs("spill", "上限", spill, valueOf(trace, "max")) : undefined) ??
        (expected.grows
          ? differs(
              "larger",
              "大きいほど",
              [
                larger.items.length > spill.items.length,
                totalCoins(larger) > totalCoins(spill),
                larger.height > spill.height,
                larger.seconds > spill.seconds,
              ],
              [true, true, true, true],
              "物の数、金貨の合計、高さ、注ぎ終わりのどれかが増えない",
            )
          : undefined) ??
        pass
      );
    },
    calibrations: [
      {
        name: "1つ大きくしても同じ受け皿",
        law: "大きいほど",
        history: { constructed: "いちばん小さい受け皿" },
        corrupt: (trace) => {
          const spill = valueOf(trace, "spill");
          return corrupt("larger", () => spill)(trace);
        },
      },
      {
        name: "2回目で注ぎ終わりが変わる",
        law: "同じ入力",
        history: { constructed: "いちばん小さい受け皿" },
        corrupt: corrupt("again", (spill) => ({ ...spill, seconds: spill.seconds + 0.1 })),
      },
      {
        name: "上限を超えると置き方が変わる",
        law: "上限",
        history: { constructed: "上限を超える" },
        corrupt: corrupt("max", () => ({ items: [], height: 0, seconds: 0 })),
      },
    ],
  }),
);

oracleProperty(
  guarded({
    id: "spill-layout: 列と数",
    law: law(
      "level を 1〜HOARD_MAX に丸めた大きさ s で: items は奥の列の柱（y が 0.32 で、場所が -s + 1.5 から 1 ずつ 2s - 2 本）、手前の列の柱（y が 0 で、-s から 1 ずつ 2s + 1 本）、寝た金貨 2 + 2s 枚の順に並び、名前は重ならない。柱は場所から横に ±0.04 だけずれ、枚数は 4 + 4s を場所の |x| 1 ごとに 6% 減らした数の 0.8〜1.2 倍を丸めたもの。寝た金貨は x が -s〜s、y が -0.12〜-0.02、傾きが ±18 度で、傾きは横の場所とも奥行きとも別の揺らぎ（どの金貨も幅の中の割合が傾きと同じ、にはならない）。",
    ),
    owns: ["src/client/spill-layout.ts"],
    work: WORK,
    histories,
    model,
    driver,
    reached: (history) => reachedOf(history),
    check: (_history, trace, expected) => {
      if (expected.empty) return pass;
      const spill = valueOf(trace, "spill");
      const keys = spill.items.map((item) => item.key);
      const shape = spill.items.map((item) =>
        item.kind === "pillar" ? { kind: item.kind, slot: slotOf(item), y: item.y } : { kind: item.kind },
      );
      const coins = coinsOf(spill);
      const pillarOut = pillarsOf(spill).flatMap((item, i) => {
        const place = expected.pillars[i];
        if (!place) return [`${item.key} はないはずの柱`];
        return [
          ...outsideOf(item.key, item.x, place.slot - 0.04, place.slot + 0.04),
          ...outsideOf(`${item.key} の枚数`, item.n, place.low, place.high),
        ];
      });
      const coinOut = coins.flatMap((coin) => [
        ...outsideOf(coin.key, coin.x, -expected.size, expected.size),
        ...outsideOf(`${coin.key} の y`, coin.y, -0.12, -0.02),
        ...outsideOf(`${coin.key} の傾き`, coin.rotation, -18, 18),
      ]);
      return (
        differs(
          "spill",
          "列",
          shape,
          [
            ...expected.pillars.map(({ slot, y }) => ({ kind: "pillar", slot, y })),
            ...Array.from({ length: expected.coins }, () => ({ kind: "coin" })),
          ],
          "柱の場所と描く順、寝た金貨の数",
        ) ??
        differs("spill", "列", new Set(keys).size, keys.length, "名前が重なる") ??
        differs("spill", "揺らぎの幅", [...pillarOut, ...coinOut], []) ??
        differs("spill", "傾きの揺らぎ", sharedNoise(coins, expected.size), [], "傾きと同じ揺らぎの場所") ??
        pass
      );
    },
    calibrations: [
      {
        name: "手前の列から描く",
        law: "列",
        history: { constructed: "いちばん大きい受け皿" },
        corrupt: corrupt("spill", (spill) => ({
          ...spill,
          items: [...pillarsOf(spill).filter((item) => item.y === 0), ...spill.items.filter((item) => item.y !== 0)],
        })),
      },
      {
        name: "傾きを横の場所と同じ揺らぎから取る",
        law: "傾きの揺らぎ",
        history: { constructed: "いちばん大きい受け皿" },
        corrupt: corrupt("spill", (spill) => ({
          ...spill,
          items: spill.items.map((item) =>
            item.kind === "coin" ? { ...item, rotation: round3((item.x / HOARD_MAX) * 18) } : item,
          ),
        })),
      },
      {
        name: "柱を揺らぎの幅より横にずらす",
        law: "揺らぎの幅",
        history: { constructed: "いちばん小さい受け皿" },
        corrupt: corrupt("spill", (spill) => ({
          ...spill,
          items: spill.items.map((item) => (item.kind === "pillar" ? { ...item, x: item.x + 0.2 } : item)),
        })),
      },
    ],
  }),
);

oracleProperty(
  guarded({
    id: "spill-layout: 注ぐ順",
    law: law(
      "柱は払い出し口に近い順（場所の |x| が小さい順、同じなら左から）に、k 番目が 0.14k 秒（小数3桁）に注ぎ始め、積む長さは枚数 × 0.035 秒、落とす数は積む長さを 0.3 秒で割って切り上げた数（落とす数 × 0.3 が積む長さ以上で、1つ少ないと足りない）。寝た金貨は i 枚目（0 から）が 最後の柱の注ぎ始め × i ÷ 枚数 秒に落ち始める。注ぎ終わりは、どの柱についても 注ぎ始め + 0.3 + 積む長さ のいちばん遅いもので、どの寝た金貨もそれより前に、落ち始めから 0.5 秒で止まる。CoinSpill が styles に渡す落ちる長さは、柱の金貨が 0.3 秒（COIN_FALL）、寝た金貨が 0.5 秒（COIN_DROP）。",
    ),
    owns: ["src/client/spill-layout.ts"],
    work: WORK,
    histories,
    model,
    driver,
    reached: (history) => reachedOf(history),
    check: (_history, trace, expected) => {
      const durations = trace.find((each) => each.checkpoint === "durations")!.value;
      const verdict = differs("durations", "落ちる長さ", durations, { drop: COIN_DROP, fall: COIN_FALL });
      if (verdict) return verdict;
      if (expected.empty) return pass;
      const spill = valueOf(trace, "spill");
      const pillars = pillarsOf(spill);
      const coins = coinsOf(spill);
      const timing = pillars.map((item) => ({ key: item.key, at: item.at, grow: item.grow }));
      const due = pillars.map((item, i) => ({
        key: item.key,
        at: round3((expected.pillars[i]?.start ?? Number.NaN) * STAGGER),
        grow: round3(item.n * PER_COIN),
      }));
      const drops = pillars.flatMap((item) =>
        round3(item.drops * COIN_FALL) >= item.grow && round3((item.drops - 1) * COIN_FALL) < item.grow
          ? []
          : [`${item.key}: ${item.drops} 枚を落として ${item.grow} 秒積む`],
      );
      const ends = round3(Math.max(...pillars.map((item) => item.at + COIN_FALL + item.grow)));
      const late = coins.flatMap((coin) => (coin.at + COIN_DROP < spill.seconds ? [] : [coin.key]));
      return (
        differs("spill", "注ぐ順", timing, due, "柱の注ぎ始めか積む長さ") ??
        differs("spill", "注ぐ順", drops, [], "落とす数") ??
        differs(
          "spill",
          "注ぐ順",
          coins.map((coin) => coin.at),
          expected.coinAt.map((at) => round3(at)),
          "寝た金貨の落ち始め",
        ) ??
        differs("spill", "注ぎ終わり", spill.seconds, ends) ??
        differs("spill", "注ぎ終わり", late, [], "注ぎ終わりまでに止まらない寝た金貨") ??
        pass
      );
    },
    calibrations: [
      {
        name: "柱と寝た金貨の落ちる長さを入れ替える",
        law: "落ちる長さ",
        history: { constructed: "いちばん小さい受け皿" },
        corrupt: (trace) =>
          trace.map((each) =>
            each.checkpoint === "durations" ? { ...each, value: { drop: COIN_FALL, fall: COIN_DROP } } : each,
          ),
      },
      {
        name: "端の柱から注ぐ",
        law: "注ぐ順",
        history: { constructed: "いちばん大きい受け皿" },
        corrupt: corrupt("spill", (spill) => {
          const ats = pillarsOf(spill).map((item) => item.at);
          const reversed = ats.toReversed();
          return {
            ...spill,
            items: spill.items.map((item) =>
              item.kind === "pillar" ? { ...item, at: reversed[ats.indexOf(item.at)]! } : item,
            ),
          };
        }),
      },
      {
        name: "1枚目が落ちる長さを足さずに注ぎ終わりを決める",
        law: "注ぎ終わり",
        history: { constructed: "いちばん大きい受け皿" },
        corrupt: corrupt("spill", (spill) => ({
          ...spill,
          seconds: round3(Math.max(...pillarsOf(spill).map((item) => item.at + item.grow))),
        })),
      },
    ],
  }),
);
