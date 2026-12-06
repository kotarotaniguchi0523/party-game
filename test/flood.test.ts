/**
 * 1つの接続から受けるメッセージの枠（src/server/flood.ts）。
 */
import { describe, expect, it } from "vite-plus/test";
import { BURST, spend } from "../src/server/flood";

describe("メッセージの枠（spend）", () => {
  it("つないだばかりの接続は 40 通まで続けて送れ、41 通目で使い切る", () => {
    // Arrange
    let bucket = { allowance: BURST, at: 0 };
    const left: number[] = [];

    // Act
    for (let i = 0; i < BURST + 1; i += 1) {
      const allowance = spend(bucket, 0);
      left.push(allowance);
      bucket = { allowance, at: 0 };
    }

    // Assert
    expect(left.slice(0, 3)).toEqual([39, 38, 37]);
    expect(left.at(-2)).toBe(0);
    expect(left.at(-1)).toBe(-1);
  });

  it.for([
    [0, 0, -1],
    [50, 0, 0],
    [1000, 5, 24],
    [10_000, 0, 39],
    [10_000, 39, 39],
  ] as const)(
    "%i ms たって、残り %i 通から1通受けたら、残りは %i 通（1秒に 20 通戻り、40 通まで）",
    ([ms, allowance, expected]) => {
      // Act
      const left = spend({ allowance, at: 1000 }, 1000 + ms);

      // Assert
      expect(left).toBe(expected);
    },
  );
});
