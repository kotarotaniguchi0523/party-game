/**
 * チームの色と、コインの枚数の書き方（src/components/team.ts）。区切りの記号は端末の言語で変わるので、符号と数字だけを確かめる。
 */
import { describe, expect, it } from "vite-plus/test";
import { HOME_CODE_FIELD } from "../src/client/room-url";
import {
  choiceOf,
  formatCoins,
  formatDelta,
  NICKNAME_FIELD,
  NO_TEAM,
  TEAM_FIELD,
  teamIdOf,
  teamStyle,
} from "../src/components/team";

/** 書いた文字から、符号と数字だけを残す（区切りの記号を落とす）。 */
const signAndDigits = (text: string) => text.replaceAll(/[^\d+-]/gu, "");

describe("コインの枚数", () => {
  it("枚数は符号を付けずに3桁ごとに区切り、数字は変えない", () => {
    // Act
    const text = formatCoins(12_500);

    // Assert
    expect(signAndDigits(text)).toBe("12500");
    expect(text).not.toBe("12500");
  });

  it.for([
    { delta: 1200, shown: "+1200" },
    { delta: -300, shown: "-300" },
    { delta: 0, shown: "0" },
  ])("増減は増えたら +、減ったら -、0 は符号なし: $delta", ({ delta, shown }) => {
    // Act
    const text = formatDelta(delta);

    // Assert
    expect(signAndDigits(text)).toBe(shown);
  });
});

describe("チームの色", () => {
  it.for([
    { index: 0, team: "var(--team-1)", ink: "var(--team-1-ink)" },
    { index: 7, team: "var(--team-8)", ink: "var(--team-8-ink)" },
  ])("並び順の $index 番目のチームは、styles の色の変数を使う", ({ index, team, ink }) => {
    // Act
    const style = teamStyle(index);

    // Assert
    expect(style).toEqual({ "--team": team, "--team-ink": ink });
  });
});

describe("チームを選ぶ欄の値", () => {
  it("チームに入らないを選んだら null、チームを選んだらその ID を送る", () => {
    // Act
    const sent = [teamIdOf(NO_TEAM), teamIdOf("t1")];

    // Assert
    expect(sent).toEqual([null, "t1"]);
    expect(NO_TEAM).not.toMatch(/^t\d+$/u);
  });

  it("いまのチームから欄の値に戻すと、送る値に戻せる（チームなしは NO_TEAM）", () => {
    // Act
    const choices = [choiceOf(null), choiceOf("t1")];

    // Assert
    expect(choices).toEqual([NO_TEAM, "t1"]);
    expect(choices.map((choice) => teamIdOf(choice))).toEqual([null, "t1"]);
  });
});

describe("フォームの欄の名前", () => {
  it("どの欄も名前があり、重ならない（名前のない欄はフォームの送る値に入らず、同じ名前は1つの値にまとまる）", () => {
    // Arrange
    const names = [NICKNAME_FIELD, TEAM_FIELD, HOME_CODE_FIELD];

    // Act
    const empty = names.filter((name) => name.trim() === "");

    // Assert
    expect(empty).toEqual([]);
    expect(new Set(names).size).toBe(names.length);
  });
});
