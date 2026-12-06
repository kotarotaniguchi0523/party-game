import { describe, expect, it } from "vite-plus/test";
import { formatCoins, formatDelta, teamStyle } from "../src/components/team";

// チームの色と、コインの枚数の書き方。区切りの記号は端末の言語で変わるので、符号と数字だけを確かめる

const digits = (text: string) => text.replaceAll(/\D/gu, "");

describe("コインの枚数", () => {
  it("枚数は符号を付けず、3桁ごとに区切っても数字は変わらない", () => {
    // Act
    const text = formatCoins(12_500);

    // Assert
    expect(digits(text)).toBe("12500");
    expect(text.length).toBeGreaterThan("12500".length);
  });

  it("増減は増えたら +、減ったら -、0 は符号なし", () => {
    // Act
    const texts = [formatDelta(1200), formatDelta(-300), formatDelta(0)];

    // Assert
    expect(texts[0]!.startsWith("+")).toBe(true);
    expect(digits(texts[0]!)).toBe("1200");
    expect(texts[1]!.startsWith("-")).toBe(true);
    expect(texts[2]).toBe("0");
  });
});

describe("チームの色", () => {
  it("並び順の 0 番目のチームは、styles の --team-1 と --team-1-ink を使う", () => {
    // Act
    const style = teamStyle(0) as Record<string, string>;

    // Assert
    expect(style).toEqual({ "--team": "var(--team-1)", "--team-ink": "var(--team-1-ink)" });
  });
});
