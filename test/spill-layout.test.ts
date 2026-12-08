import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";
import { noise, round } from "../src/client/chip-layout";
import { HOARD_MAX, pillarHeight } from "../src/client/coin-layout";
import { COIN_DROP, COIN_FALL, layoutSpill } from "../src/client/spill-layout";
import type { Spill, SpillItem } from "../src/client/spill-layout";
import { expectFills } from "./fixtures";

type Pillar = Extract<SpillItem, { kind: "pillar" }>;
type Coin = Extract<SpillItem, { kind: "coin" }>;
const pillarsOf = (spill: Spill) => spill.items.filter((item): item is Pillar => item.kind === "pillar");
const coinsOf = (spill: Spill) => spill.items.filter((item): item is Coin => item.kind === "coin");
const totalCoins = (spill: Spill) => pillarsOf(spill).reduce((sum, item) => sum + item.n, 0);
/** 揺らぎを除いた柱の場所（真ん中からの x）。柱の横の揺らぎは ±0.04 なので、0.5 の刻みに丸めると戻る（-0 は 0 にする）。 */
const slotOf = (item: SpillItem) => Math.round(item.x * 2) / 2 + 0;

/** 揺らぎの範囲を確かめる種。揺らぎが範囲の両端の近くまで届くことも、この数で見る。 */
const SEEDS = Array.from({ length: 300 }, (_, i) => `seed${i}`);
const LEVELS = [1, 2, 3, 4, 5] as const;
/** すべての種とすべての大きさで、`pick` で選んだ値。 */
const across = <T>(pick: (spill: Spill, level: number) => T[]) =>
  LEVELS.flatMap((level) => SEEDS.flatMap((seed) => pick(layoutSpill(seed, level), level)));

describe("layoutSpill", () => {
  it("同じ入力なら同じ置き方と順になる", () => {
    // Act
    const [first, second] = [layoutSpill("round-3-spill", 4), layoutSpill("round-3-spill", 4)];

    // Assert
    expect(first).toEqual(second);
  });

  it.for([0, -1])("大きさが %i なら何も置かない", (level) => {
    // Act
    const spill = layoutSpill("x", level);

    // Assert
    expect(spill).toEqual({ items: [], height: 0, seconds: 0 });
  });

  it("上限より大きい大きさは、上限と同じ置き方", () => {
    // Act
    const [over, max] = [layoutSpill("over", HOARD_MAX + 2), layoutSpill("over", HOARD_MAX)];

    // Assert
    expect(over).toEqual(max);
  });

  it("大きいほど、柱も金貨も多く、山が高く、積み終わるまで長い", () => {
    fc.assert(
      // Arrange: fast-check が種と大きさを作る
      fc.property(fc.string(), fc.integer({ min: 1, max: HOARD_MAX - 1 }), (seed, level) => {
        // Act
        const [smaller, larger] = [layoutSpill(seed, level), layoutSpill(seed, level + 1)];

        // Assert
        expect(larger.items.length).toBeGreaterThan(smaller.items.length);
        expect(totalCoins(larger)).toBeGreaterThan(totalCoins(smaller));
        expect(larger.height).toBeGreaterThan(smaller.height);
        expect(larger.seconds).toBeGreaterThan(smaller.seconds);
      }),
    );
  });

  it("どの大きさでも、真ん中から金貨 5.6 枚分の幅、4 枚分の高さに収まり、4 秒で注ぎ終わる（360px の画面で横にはみ出さない）", () => {
    fc.assert(
      // Arrange: fast-check が種と大きさを作る
      fc.property(fc.string(), fc.integer({ min: 1, max: HOARD_MAX + 2 }), (seed, level) => {
        // Act
        const spill = layoutSpill(seed, level);

        // Assert
        expect(Math.max(...spill.items.map((item) => Math.abs(item.x) + 0.5))).toBeLessThanOrEqual(5.6);
        expect(spill.height).toBeLessThanOrEqual(4);
        expect(spill.seconds).toBeLessThanOrEqual(4);
        expect(Math.min(...spill.items.map((item) => item.at))).toBe(0);
      }),
    );
  });

  it.for(LEVELS)("大きさ %i: 奥の列、手前の列、寝た金貨の数と描く順。名前（React の key）はどれも違う", (level) => {
    // Act
    const { items } = layoutSpill("count", level);

    // Assert
    const back = 2 * level - 2;
    const front = 2 * level + 1;

    expect(items.map((item) => [item.kind, item.y > 0 ? "back" : "front"].join(":"))).toEqual([
      ...Array.from({ length: back }, () => "pillar:back"),
      ...Array.from({ length: front }, () => "pillar:front"),
      ...Array.from({ length: 2 + level * 2 }, () => "coin:front"),
    ]);
    expect(new Set(items.map((item) => item.key)).size).toBe(items.length);
  });

  it.for(LEVELS)("大きさ %i: 手前の列は真ん中から 1 ずつ、奥の列はその間に 0.32 上げて並べる", (level) => {
    // Act
    const pillars = pillarsOf(layoutSpill("slots", level));

    // Assert
    const front = Array.from({ length: 2 * level + 1 }, (_, i) => i - level);
    const back = Array.from({ length: 2 * level - 2 }, (_, i) => i - level + 1.5);

    expect(pillars.filter((item) => item.y === 0).map((item) => slotOf(item))).toEqual(front);
    expect(pillars.filter((item) => item.y > 0).map((item) => slotOf(item))).toEqual(back);
    expect(new Set(pillars.filter((item) => item.y > 0).map((item) => item.y))).toEqual(
      new Set(level === 1 ? [] : [0.32]),
    );
  });

  it("柱は横に ±0.04 だけ揺らす", () => {
    // Act
    const offsets = across((spill) => pillarsOf(spill).map((item) => item.x - slotOf(item)));

    // Assert
    expectFills(offsets, -0.04, 0.04, 0.005);
  });

  it("柱の金貨は 4 + 大きさ × 4 枚を、真ん中から 1 離れるごとに 6% 減らし、±20% 揺らす（揺らぎは両端の近くまで届く）", () => {
    // Act: 揺らぎの前の数（mid）と、積んだ数
    const pillars = across((spill, level) =>
      pillarsOf(spill).map((item) => ({ n: item.n, mid: (4 + level * 4) * (1 - Math.abs(slotOf(item)) * 0.06) })),
    );

    // Assert
    expect(pillars.filter(({ n, mid }) => n < Math.round(mid * 0.8) || n > Math.round(mid * 1.2))).toEqual([]);

    expectFills(
      pillars.map(({ n, mid }) => n / mid),
      0.8 - 0.5 / 7.52,
      1.2 + 0.5 / 7.52,
      0.08,
    );
  });

  it.for(LEVELS)(
    "大きさ %i: 払い出し口に近い柱から 0.14 秒ずつ遅らせて積み始め（同じ近さなら左から）、1枚を 0.035 秒で積む",
    (level) => {
      // Act
      const spill = layoutSpill("order", level);

      // Assert
      const pillars = pillarsOf(spill).toSorted((left, right) => left.at - right.at);
      const slots = pillars.map((item) => slotOf(item));

      expect(pillars.map((item) => item.at)).toEqual(pillars.map((_, i) => round(i * 0.14)));
      expect(slots).toEqual(slots.toSorted((left, right) => Math.abs(left) - Math.abs(right) || left - right));
      expect(pillars.map((item) => item.grow)).toEqual(pillars.map((item) => round(item.n * 0.035)));
    },
  );

  it("柱の金貨は 0.3 秒で落ち、落とす数は積むあいだを 0.3 秒で割って切り上げる（最後の1枚が落ちきってから積み終わる）", () => {
    // Act
    const pillars = across((spill) => pillarsOf(spill));

    // Assert
    expect(COIN_FALL).toBe(0.3);

    for (const { grow, drops } of pillars) {
      expect(round(drops * COIN_FALL)).toBeGreaterThanOrEqual(grow);
      expect(round((drops - 1) * COIN_FALL)).toBeLessThan(grow);
    }
  });

  it.for(LEVELS)(
    "大きさ %i: 注ぎ終わるのは、どの柱も1枚目が落ちてから積み終わったときで、どの寝た金貨もそれまでに落ちて止まる",
    (level) => {
      // Act
      const spills = SEEDS.map((seed) => layoutSpill(seed, level));

      // Assert
      for (const spill of spills) {
        const ends = pillarsOf(spill).map((item) => item.at + COIN_FALL + item.grow);

        expect(spill.seconds).toBe(round(Math.max(...ends)));
        expect(Math.max(...coinsOf(spill).map((item) => item.at + COIN_DROP))).toBeLessThan(spill.seconds);
      }
    },
  );

  it.for(LEVELS)("大きさ %i: 山の高さは、いちばん高い柱の上の端", (level) => {
    // Act
    const spill = layoutSpill("height", level);

    // Assert
    expect(spill.height).toBe(round(Math.max(...pillarsOf(spill).map((item) => item.y + pillarHeight(item.n)))));
  });

  it.for(LEVELS)("大きさ %i: 寝た金貨は、柱を積み始めるあいだに間を空けずに1枚ずつ落とす", (level) => {
    // Act
    const spill = layoutSpill("coins", level);

    // Assert
    const coins = coinsOf(spill);
    const last = Math.max(...pillarsOf(spill).map((item) => item.at));

    expect(coins.map((item) => item.at)).toEqual(coins.map((_, i) => round((i / coins.length) * last)));
  });

  it.for(LEVELS)("大きさ %i: 寝た金貨は、手前の列の端から端まで（-大きさ〜大きさ）散らす", (level) => {
    // Act
    const xs = SEEDS.flatMap((seed) => coinsOf(layoutSpill(seed, level)).map((item) => item.x));

    // Assert
    expectFills(xs, -level, level, 0.05);
  });

  it("寝た金貨は、床の -0.12〜-0.02 に ±18 度で置く", () => {
    // Act
    const heights = across((spill) => coinsOf(spill).map((item) => item.y));
    const tilts = across((spill) => coinsOf(spill).map((item) => item.rotation));

    // Assert
    expectFills(heights, -0.12, -0.02, 0.005);
    expectFills(tilts, -18, 18, 1);
  });

  it("揺らぎは種と物の名前で決まり、物ごとに違う（柱の横の揺らぎ、寝た金貨の場所と、奥行きと別の傾き）", () => {
    // Act
    const spill = layoutSpill("names", HOARD_MAX);

    // Assert
    const jitter = (item: SpillItem) => round((noise(`names:${item.key}`)[1] - 0.5) * 0.08);

    expect(pillarsOf(spill).map((item) => round(item.x - slotOf(item)))).toEqual(
      pillarsOf(spill).map((item) => jitter(item)),
    );
    expect(coinsOf(spill).map((item) => item.x)).toEqual(
      coinsOf(spill).map((item) => round((noise(`names:${item.key}`)[0] - 0.5) * 2 * HOARD_MAX)),
    );
    expect(coinsOf(spill).map((item) => item.rotation)).toEqual(
      coinsOf(spill).map((item) => round((noise(`names:${item.key.replace("c", "r")}`)[0] - 0.5) * 36)),
    );
  });
});
