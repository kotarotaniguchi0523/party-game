/** 盤面のカードの熱さ（src/components/heat.ts）。オッズが2倍になるごとに1段上がり、4段で止まる。 */
import { describe, expect, it } from "vite-plus/test";
import { heatOf } from "../src/components/heat";

describe("カードの熱さ", () => {
  it.for([
    [1.5, 0],
    [2, 1],
    [3.9, 1],
    [4, 2],
    [8, 3],
    [16, 4],
    [30, 4],
    [100, 4],
  ] as const)("オッズ ×%d は %d 段", ([odds, heat]) => {
    // Act
    const actual = heatOf(odds);

    // Assert
    expect(actual).toBe(heat);
  });
});
