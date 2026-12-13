/** 局面から結果の見せ方を決める関数（src/client/results.ts）。atoms を通さずに、端の入力を確かめる。 */
import { describe, expect, it } from "vite-plus/test";
import { winOf } from "../src/client/results";
import { artistA } from "./fixtures";

describe("自チームの開示の結果（winOf）", () => {
  const settled = { answers: ["a-summer"], payouts: { t1: 220 }, deltas: { t1: 120 } };
  const bets = [{ opId: "o1", memberId: "m1", teamId: "t1", wordId: "a-summer", amount: 100 }];

  it("盤面のワードがまだないときは、結果があっても出さない", () => {
    // Act
    const win = winOf(settled, [], bets, "t1");

    // Assert
    expect(win).toBeNull();
  });

  it("盤面のワードがあれば、増やした額と払い戻しと段階を出す", () => {
    // Act
    const win = winOf(settled, artistA.words, bets, "t1");

    // Assert
    expect(win).toEqual({ coins: 120, paid: 220, tier: "small" });
  });
});
