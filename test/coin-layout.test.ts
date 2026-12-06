import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";
import { CHIP_SHAPE, chipHeight, round } from "../src/client/chip-layout";
import type { Denom } from "../src/client/chip-layout";
import { HOARD_MAX, layoutHoard, pillarHeight } from "../src/client/coin-layout";
import type { Hoard, HoardItem } from "../src/client/coin-layout";
import { EDGE_HOARD, FOOT_HOARD, LOBBY_HOARD, TOP_HOARD } from "../src/components/hoards";
import { expectFills } from "./fixtures";

const tallest = (hoard: Hoard) =>
  Math.max(...hoard.items.map((item) => (item.kind === "pillar" ? pillarHeight(item.n) : 0)));

describe("layoutHoard", () => {
  it("同じ入力なら同じ置き方になる", () => {
    // Act
    const [first, second] = [layoutHoard("result:1", 3), layoutHoard("result:1", 3)];

    // Assert
    expect(first).toEqual(second);
  });

  it("大きさが 0 なら何も置かない", () => {
    // Act
    const hoard = layoutHoard("x", 0);

    // Assert
    expect(hoard).toEqual({ items: [], height: 0 });
  });

  it("大きいほど、柱が高く、置くものが多い", () => {
    fc.assert(
      // Arrange: fast-check が種と大きさを作る
      fc.property(fc.string(), fc.integer({ min: 1, max: HOARD_MAX - 1 }), (seed, level) => {
        // Act
        const [smaller, larger] = [layoutHoard(seed, level), layoutHoard(seed, level + 1)];

        // Assert
        expect(tallest(larger)).toBeGreaterThan(tallest(smaller));
        expect(larger.items.length).toBeGreaterThan(smaller.items.length);
      }),
    );
  });

  it("どの大きさでも、端から金貨 6 枚分の幅、5 枚分の高さに収まる（360px の画面で両側に置いても横にはみ出さない）", () => {
    fc.assert(
      // Arrange: fast-check が種と大きさを作る
      fc.property(fc.string(), fc.integer({ min: 1, max: HOARD_MAX + 2 }), (seed, level) => {
        // Act
        const hoard: Hoard = layoutHoard(seed, level);

        // Assert
        expect(Math.max(...hoard.items.map((item) => item.x + 0.5))).toBeLessThanOrEqual(6);
        expect(hoard.height).toBeLessThanOrEqual(5);
        expect(hoard.items.filter((item) => item.x < 0)).toEqual([]);
      }),
    );
  });

  it.for([
    { name: "layoutHoard の山", items: () => layoutHoard("chips", HOARD_MAX).items },
    { name: "決まった形の山（hoards.ts）", items: () => [TOP_HOARD, EDGE_HOARD, FOOT_HOARD, LOBBY_HOARD].flat() },
  ])("チップの形は置き方の計算（CHIP_SHAPE）と同じ: $name", ({ items }) => {
    // Act
    const chips = items().flatMap((item) => (item.kind === "chip" ? [item] : []));

    // Assert
    expect(chips.length).toBeGreaterThan(0);
    expect(chips.map((chip) => [chip.w, chip.h])).toEqual(
      chips.map((chip) => [CHIP_SHAPE[chip.denom].size, round(chipHeight(chip.denom))]),
    );
  });

  it("奥のものから描く", () => {
    // Act
    const { items } = layoutHoard("order", HOARD_MAX);

    // Assert
    expect(items.slice(1).filter((item, i) => item.z > items[i]!.z)).toEqual([]);
  });
});

/** 揺らぎの範囲を確かめる種。揺らぎが範囲の両端の近くまで届くことも、この数で見る。 */
const SEEDS = Array.from({ length: 300 }, (_, i) => `seed${i}`);
const LEVELS = [1, 2, 3, 4, 5] as const;
const EPS = 1e-9;
type Item = Hoard["items"][number];
/** 名前の頭（p、s、c、k0、k1）で分けた物を、置いた順（名前の番号の順）に。 */
const named = (hoard: Hoard, head: string) =>
  hoard.items
    .filter((item) => item.key.replace(/\d+$/u, "").replace(/:$/u, "") === head)
    .toSorted((left, right) => Number(/\d+$/u.exec(left.key)![0]) - Number(/\d+$/u.exec(right.key)![0]));
/** 柱の内側の端（傾いた山の始まり）。柱は 0.15 から 0.66 ずつ。 */
const innerOf = (level: number) => 0.15 + [2, 2, 3, 3, 3][level - 1]! * 0.66;
/** すべての種とすべての大きさで、`pick` で選んだ物の値。 */
const across = (pick: (hoard: Hoard, level: number) => number[]) =>
  LEVELS.flatMap((level) => SEEDS.flatMap((seed) => pick(layoutHoard(seed, level), level)));

describe("金貨の山の形（layoutHoard の説明 1〜4）", () => {
  it.for(LEVELS)("大きさ %i: 柱、傾いた山、金貨、チップの山の数と額面", (level) => {
    // Act
    const hoard = layoutHoard("count", level);

    // Assert
    const coins = named(hoard, "c");

    expect(named(hoard, "p")).toHaveLength([2, 2, 3, 3, 3][level - 1]!);
    expect(named(hoard, "s")).toHaveLength(level);
    expect(coins).toHaveLength(2 + level * 3);
    expect(coins.filter((item) => item.kind === "coin" && item.face === true)).toHaveLength(
      Math.floor((2 + level * 3) / 4),
    );
    expect([named(hoard, "k0").length, named(hoard, "k1").length]).toEqual(
      [
        [0, 0],
        [3, 0],
        [4, 0],
        [5, 3],
        [6, 4],
      ][level - 1],
    );
    expect(new Set(hoard.items.flatMap((item) => (item.kind === "chip" ? [item.denom] : [])))).toEqual(
      new Set(level === 1 ? [] : level <= 3 ? [100] : [500]),
    );
  });

  it.for(LEVELS)("大きさ %i: 物の名前（React の key）はどれも違う", (level) => {
    // Act
    const keys = layoutHoard("keys", level).items.map((item) => item.key);

    // Assert
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("立てかけた金貨は4枚に1枚（4枚目ごと）", () => {
    // Act
    const coins = named(layoutHoard("face", HOARD_MAX), "c");

    // Assert
    expect(coins.map((item) => item.kind === "coin" && item.face === true)).toEqual(coins.map((_, i) => i % 4 === 3));
  });

  it("柱は端から 0.66 ずつ並べ、横の揺らぎは ±0.05", () => {
    // Act
    const offsets = across((hoard) => named(hoard, "p").map((item, i) => item.x - (0.15 + i * 0.66)));

    // Assert
    expectFills(offsets, -0.05, 0.05, 0.01);
  });

  it("柱の金貨の数は、大きさ × 6 枚を奥から 24% ずつ減らし、±15% 揺らす", () => {
    // Act
    const ratios = across((hoard, level) =>
      named(hoard, "p").flatMap((item, i) =>
        item.kind === "pillar" && level >= 3 ? [item.n / (level * 6 * (1 - i * 0.24))] : [],
      ),
    );

    // Assert
    expectFills(ratios, 0.85 - 0.5 / 9.36, 1.15 + 0.5 / 9.36, 0.08);
  });

  it("傾いた山は、柱の内側から 0.42 ずつ（+0〜0.1）、金貨 2〜5 枚を 14〜40 度傾けて、少し浮かせて置く", () => {
    // Act
    const offsets = across((hoard, level) => named(hoard, "s").map((item, i) => item.x - (innerOf(level) + i * 0.42)));
    const coins = across((hoard) => named(hoard, "s").map((item) => (item.kind === "pillar" ? item.n : 0)));
    const tilts = across((hoard) => named(hoard, "s").map((item) => item.rotation));
    const lifts = across((hoard) => named(hoard, "s").flatMap((item) => [item.y, item.z]));

    // Assert
    expectFills(offsets, 0, 0.1, 0.01);
    expectFills(coins, 2, 5, 0.5);
    expectFills(tilts, 14, 40, 1);
    expectFills(lifts, 0.04, 0.14, 0.01);
  });

  it("金貨は端から 0.2 から、傾いた山の先の 0.5 まで散らす", () => {
    // Act
    const spans = across((hoard, level) =>
      named(hoard, "c").map((item) => (item.x - 0.2) / (innerOf(level) + level * 0.42 + 0.5 - 0.2)),
    );

    // Assert
    expectFills(spans, 0, 1, 0.01);
  });

  it("寝た金貨は床の -0.06〜0.08 に ±18 度、立てかけた金貨は 0.02 に ±25 度で置き、どれも置いた高さの少し手前に描く", () => {
    // Act
    const coins = across((hoard) => named(hoard, "c").map((_, i) => i)).length;
    const flat = (pick: (item: Item) => number) =>
      across((hoard) => named(hoard, "c").flatMap((item) => (item.kind === "coin" && !item.face ? [pick(item)] : [])));
    const face = (pick: (item: Item) => number) =>
      across((hoard) => named(hoard, "c").flatMap((item) => (item.kind === "coin" && item.face ? [pick(item)] : [])));

    // Assert
    expect(coins).toBeGreaterThan(0);

    expectFills(
      flat((item) => item.y),
      -0.06,
      0.08,
      0.01,
    );
    expectFills(
      flat((item) => item.rotation),
      -18,
      18,
      1,
    );

    expect(new Set(face((item) => item.y))).toEqual(new Set([0.02]));

    expectFills(
      face((item) => item.rotation),
      -25,
      25,
      1.5,
    );

    expect(
      new Set([...flat((item) => item.y - item.z), ...face((item) => item.y - item.z)].map((value) => round(value))),
    ).toEqual(new Set([0.01]));
  });

  it("チップの山は、1つ目を端から 0.45〜0.75 に、2つ目を柱の内側の端の 0.2 手前から 0.3 の幅に置き、±0.04、±4 度だけ揺らす", () => {
    // Act
    const bases = (head: string, from: (level: number) => number) =>
      across((hoard, level) => {
        const chips = named(hoard, head);
        return chips.length === 0
          ? []
          : [(Math.min(...chips.map((item) => item.x)) + Math.max(...chips.map((item) => item.x))) / 2 - from(level)];
      });
    const wobble = across((hoard) =>
      ["k0", "k1"].flatMap((head) => {
        const xs = named(hoard, head).map((item) => item.x);
        return xs.length === 0 ? [] : [Math.max(...xs) - Math.min(...xs)];
      }),
    );
    const tilts = across((hoard) => hoard.items.flatMap((item) => (item.kind === "chip" ? [item.rotation] : [])));

    // Assert
    expectFills(
      bases("k0", () => 0.45),
      -0.04,
      0.34,
      0.03,
    );
    expectFills(
      bases("k1", (level) => innerOf(level) - 0.2),
      -0.04,
      0.34,
      0.03,
    );

    expect(Math.max(...wobble)).toBeLessThanOrEqual(0.08 + EPS);
    expect(Math.max(...wobble)).toBeGreaterThan(0.06);

    expectFills(tilts, -4, 4, 0.3);
  });

  it.for([4, 5])(
    "大きさ %i: チップは足もとの少し下から縁の厚みずつ積み、2つ目の山は少し上で、1つ目より奥、どの物より手前",
    (level) => {
      // Act
      const hoard = layoutHoard("stack", level);

      // Assert
      const denom: Denom = 500;
      const { edge } = CHIP_SHAPE[denom];
      const [front, back] = [named(hoard, "k0"), named(hoard, "k1")];

      expect(front.map((item) => item.y)).toEqual(front.map((_, i) => round(-0.1 + i * edge)));
      expect(back.map((item) => item.y)).toEqual(back.map((_, i) => round(-0.05 + i * edge)));
      expect(new Set(front.map((item) => item.z))).toEqual(new Set([-0.2]));
      expect(new Set(back.map((item) => round(item.z)))).toEqual(new Set([-0.15]));
      expect(Math.min(...hoard.items.filter((item) => item.kind !== "chip").map((item) => item.z))).toBeGreaterThan(
        -0.15,
      );
    },
  );
});

describe("決まった形の山（hoards.ts）", () => {
  const HOARDS = { TOP_HOARD, EDGE_HOARD, FOOT_HOARD, LOBBY_HOARD };
  const kinds = (items: readonly HoardItem[]) => ({
    pillars: items.filter((item) => item.kind === "pillar").length,
    lying: items.filter((item) => item.kind === "coin" && item.face !== true).length,
    standing: items.filter((item) => item.kind === "coin" && item.face === true).length,
    chips: items.flatMap((item) => (item.kind === "chip" ? [item.denom] : [])),
  });

  it.for(Object.entries(HOARDS))("%s: 置くものがあり、key は山の中で重ならない", ([, items]) => {
    // Act
    const keys = items.map((item) => item.key);

    // Assert
    expect(keys.length).toBeGreaterThan(0);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it.for([
    ["TOP_HOARD", { pillars: 2, lying: 1, standing: 1, chips: [] }],
    ["EDGE_HOARD", { pillars: 1, lying: 0, standing: 1, chips: [500, 500, 500] }],
    ["FOOT_HOARD", { pillars: 2, lying: 1, standing: 1, chips: [500, 500, 500] }],
    ["LOBBY_HOARD", { pillars: 1, lying: 1, standing: 0, chips: [50, 100, 500] }],
  ] as const)("%s に置くもの（hoards.ts の説明のとおり）", ([name, expected]) => {
    // Act
    const found = kinds(HOARDS[name]);

    // Assert
    expect(found).toEqual(expected);
  });

  it("盤面の足もとの山は、どれも足もとを下の帯の後ろに隠す（y が負）", () => {
    // Act
    const feet = FOOT_HOARD.map((item) => item.y);

    // Assert
    expect(feet.every((y) => y < 0)).toBe(true);
  });

  it.for(["EDGE_HOARD", "FOOT_HOARD", "LOBBY_HOARD"] as const)(
    "%s: 積んだチップは、下から 0 度、右、左の順に互い違いに傾ける",
    (name) => {
      // Act
      const tilts = HOARDS[name].flatMap((item) => (item.kind === "chip" ? [Math.sign(item.rotation)] : []));

      // Assert
      expect(tilts).toEqual([0, 1, -1]);
    },
  );
});
