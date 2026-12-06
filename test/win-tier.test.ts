import { describe, expect, it } from "vite-plus/test";
import * as atoms from "../src/client/atoms";
import type { Bet } from "../src/shared/protocol";
import { bettingView, chip, roomStore } from "./room-store";

// 開示した曲の演出の段階（要件の「演出の仕様」）。自チームの増えた枚数が 1〜299 は small、300〜999 は medium、
// 1000 以上は large。盤面でいちばん高いオッズのワードを自チームが当て、しかも増えたときは jackpot

/** `songId` の曲を開示した局面で、m1（t1）の端末から見た演出。 */
function winOf(songId: string, answers: string[], bets: Bet[]) {
  const { store } = roomStore({ ...bettingView, phase: "revealed", deadline: null, songId, answers, bets, played: 1 });
  return store.get(atoms.myWin);
}

describe("増えた枚数の段階", () => {
  it("ちょうど 300 枚は medium、ちょうど 1000 枚は large", () => {
    // Act: 曲1の答えは夏（2倍）。300 と 1000 を置けば、同じ枚数だけ増える
    const medium = winOf("s1", ["w1"], [chip("a", "m1", "w1", 300)]);
    const large = winOf("s1", ["w1"], [chip("a", "m1", "w1", 1000)]);

    // Assert
    expect(medium).toEqual({ coins: 300, paid: 600, tier: "medium" });
    expect(large).toEqual({ coins: 1000, paid: 2000, tier: "large" });
  });
});

describe("大穴", () => {
  it("いちばん高いオッズのワードを当てても、ほかで失って減ったなら演出しない", () => {
    // Act: 自転車（14倍）に 10 を当てて 140 戻るが、外れの涙に 500 を置いていた
    const win = winOf("s3", ["w1", "w3"], [chip("a", "m1", "w3", 10), chip("b", "m1", "w2", 500)]);

    // Assert
    expect(win).toEqual({ coins: 0, paid: 140, tier: "none" });
  });

  it("ほかのチームがいちばん高いオッズのワードを当てても、自チームは大穴にならない", () => {
    // Act
    const win = winOf("s3", ["w1", "w3"], [chip("a", "m1", "w1", 100), chip("b", "m2", "w3", 10)]);

    // Assert
    expect(win).toEqual({ coins: 100, paid: 200, tier: "small" });
  });

  it("自チームのチップのどれか1枚がいちばん高いオッズのワードに当たれば大穴", () => {
    // Act: 夏（2倍）にも置いていたが、自転車（14倍）も当てた
    const win = winOf("s3", ["w1", "w3"], [chip("a", "m1", "w1", 100), chip("b", "m1", "w3", 10)]);

    // Assert
    expect(win).toEqual({ coins: 230, paid: 340, tier: "jackpot" });
  });
});
