/**
 * ゲーム設定の札のうち、選ばれている札を読む（src/components/chosen-settings.ts）。動き出す前に押した札を、/new が動き出したときに拾う。
 * ページの代わりに、選ばれている札（name と値）だけを持つ偽物を渡す。
 */
import { describe, expect, it } from "vite-plus/test";
import { chosenIn } from "../src/components/chosen-settings";
import type { Root } from "../src/components/chosen-settings";
import { DEFAULT_SETTINGS } from "../src/shared/rules";
import type { Settings } from "../src/shared/rules";

/** 項目ごとに選ばれている札の値を持つページ。`input[name="…"]:checked` だけに答える。 */
function page(checked: Record<string, string>): Root {
  const querySelector = (selector: string) => {
    const name = /^input\[name="(?<name>\w+)"\]:checked$/u.exec(selector)?.groups?.name;
    const value = name === undefined ? undefined : checked[name];
    return value === undefined ? null : { value };
  };
  return { querySelector };
}

describe("動き出す前に押した設定の札", () => {
  it("項目ごとに、選ばれている札の値を設定にする", () => {
    // Act
    const settings = chosenIn(page({ initialCoins: "1500", songCount: "5", betSeconds: "30" }), DEFAULT_SETTINGS);

    // Assert
    expect(settings).toEqual({ initialCoins: 1500, songCount: 5, betSeconds: 30 });
  });

  it("選ばれていない項目は、いまの設定のまま", () => {
    // Act
    const settings = chosenIn(page({ songCount: "15" }), DEFAULT_SETTINGS);

    // Assert
    expect(settings).toEqual({ ...DEFAULT_SETTINGS, songCount: 15 });
  });

  it("その項目で選べない値は使わない（ほかの項目の値も）", () => {
    // Act
    const settings = chosenIn(page({ initialCoins: "5", songCount: "1000", betSeconds: "abc" }), DEFAULT_SETTINGS);

    // Assert
    expect(settings).toEqual(DEFAULT_SETTINGS);
  });

  it("どの項目もいまの設定と同じなら、いまの設定をそのまま返す（描き直さない）", () => {
    // Arrange
    const now = { ...DEFAULT_SETTINGS };

    // Act
    const settings = chosenIn(page({ initialCoins: String(now.initialCoins), songCount: String(now.songCount) }), now);

    // Assert
    expect(settings).toBe(now);
  });

  it.each<{ name: string; checked: Record<string, string>; change: Partial<Settings> }>([
    { name: "最初のコイン", checked: { initialCoins: "1500" }, change: { initialCoins: 1500 } },
    { name: "曲数", checked: { songCount: "5" }, change: { songCount: 5 } },
    { name: "賭けの時間", checked: { betSeconds: "30" }, change: { betSeconds: 30 } },
  ])("$name だけ違っても、新しい設定にする", ({ checked, change }) => {
    // Act
    const settings = chosenIn(page(checked), DEFAULT_SETTINGS);

    // Assert
    expect(settings).toEqual({ ...DEFAULT_SETTINGS, ...change });
  });
});
