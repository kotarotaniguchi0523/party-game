import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";
import { chipHeight, CHIP_SHAPE, round } from "../src/client/chip-layout";
import { HOARD_MAX, layoutHoard, pillarHeight, type Hoard } from "../src/client/coin-layout";
import { EDGE_HOARD, FOOT_HOARD, LOBBY_HOARD, TOP_HOARD } from "../src/components/Dressing";

const tallest = (seed: string, level: number) =>
  Math.max(...layoutHoard(seed, level).items.map((item) => (item.kind === "pillar" ? pillarHeight(item.n) : 0)));

describe("layoutHoard", () => {
  it("同じ入力なら同じ置き方になる", () => {
    expect(layoutHoard("result:1", 3)).toEqual(layoutHoard("result:1", 3));
  });

  it("大きさが 0 なら何も置かない", () => {
    expect(layoutHoard("x", 0)).toEqual({ items: [], height: 0 });
  });

  it("大きいほど、柱が高く、置くものが多い", () => {
    fc.assert(
      fc.property(fc.string(), fc.integer({ min: 1, max: HOARD_MAX - 1 }), (seed, level) => {
        expect(tallest(seed, level + 1)).toBeGreaterThan(tallest(seed, level));
        expect(layoutHoard(seed, level + 1).items.length).toBeGreaterThan(layoutHoard(seed, level).items.length);
      }),
    );
  });

  it("どの大きさでも、端から金貨 6 枚分の幅、5 枚分の高さに収まる（360px の画面で両側に置いても横にはみ出さない）", () => {
    fc.assert(
      fc.property(fc.string(), fc.integer({ min: 1, max: HOARD_MAX + 2 }), (seed, level) => {
        const hoard: Hoard = layoutHoard(seed, level);
        expect(Math.max(...hoard.items.map((item) => item.x + 0.5))).toBeLessThanOrEqual(6);
        expect(hoard.height).toBeLessThanOrEqual(5);
        for (const item of hoard.items) expect(item.x).toBeGreaterThanOrEqual(0);
      }),
    );
  });

  it("チップの形は置き方の計算（CHIP_SHAPE）と同じ。決まった形の山（Dressing.tsx）も", () => {
    const fixed = [TOP_HOARD, EDGE_HOARD, FOOT_HOARD, LOBBY_HOARD].flat();
    for (const item of [...layoutHoard("chips", HOARD_MAX).items, ...fixed]) {
      if (item.kind !== "chip") continue;
      expect([item.w, item.h]).toEqual([CHIP_SHAPE[item.denom].size, round(chipHeight(item.denom))]);
    }
  });

  it("奥のものから描く", () => {
    const { items } = layoutHoard("order", HOARD_MAX);
    for (let i = 1; i < items.length; i++) expect(items[i]!.z).toBeLessThanOrEqual(items[i - 1]!.z);
  });
});
