import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";
import { CHIP_SHAPE, chipHeight, round } from "../src/client/chip-layout";
import { HOARD_MAX, layoutHoard, pillarHeight } from "../src/client/coin-layout";
import type { Hoard } from "../src/client/coin-layout";
import { EDGE_HOARD, FOOT_HOARD, LOBBY_HOARD, TOP_HOARD } from "../src/components/hoards";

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
