import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { ASSETS } from "../src/client/assets";
import { CHIP_SHAPE, DENOMS, FACE_RATIO } from "../src/client/chip-layout";
import { COIN_VIEW } from "../src/client/coin-layout";

/** WebP の幅と高さ（VP8X、VP8L、VP8 の見出しから）。 */
function webpSize(file: string) {
  const bytes = readFileSync(file);
  const chunk = bytes.toString("ascii", 12, 16);
  if (chunk === "VP8X") return { width: 1 + bytes.readUIntLE(24, 3), height: 1 + bytes.readUIntLE(27, 3) };
  if (chunk === "VP8L") {
    const bits = bytes.readUInt32LE(21);
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) };
  }
  return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff };
}

const all = [
  ...Object.values(ASSETS.chips).flatMap(({ face, side, tint }) => [face, side, tint]),
  ASSETS.coin,
  ASSETS.coinTilt,
  ASSETS.coinEdge,
  ASSETS.sprig,
  ASSETS.curtain,
  ASSETS.chandelier,
  ASSETS.frame,
  ASSETS.emblem,
  ASSETS.crown,
  ASSETS.laurel,
  ASSETS.felt,
];

describe("絵の一覧", () => {
  it("書いてある大きさが、src/assets の実際のファイルと同じ", () => {
    for (const { url, width, height } of all) {
      expect({ file: basename(url), ...webpSize(`src/assets/${basename(url)}`) }).toEqual({
        file: basename(url),
        width,
        height,
      });
    }
  });

  it("斜めのチップの絵（元の SVG）の縦横の比が、置き方の計算（CHIP_SHAPE）と同じ", () => {
    for (const denom of DENOMS) {
      const svg = readFileSync(`assets-src/chip-${denom}-side.svg`, "utf8");
      const [, , width, height] = svg
        .match(/viewBox="([^"]+)"/)![1]!
        .split(" ")
        .map(Number);
      const { size, edge } = CHIP_SHAPE[denom];
      expect(height! / width!).toBeCloseTo((size * FACE_RATIO + edge) / size, 3);
    }
  });

  it("金貨の柱: 上の面の楕円の高さの半分が厚みのちょうど2枚分で、styles の --coin-face と --coin-thickness が同じ", () => {
    expect(COIN_VIEW.face / 2).toBe(2 * COIN_VIEW.thickness);
    const css = readFileSync("src/styles/app.css", "utf8");
    const ratio = (name: string) =>
      css
        .match(new RegExp(`${name}:\\s*calc\\(var\\(--coin\\) \\* (\\d+) / (\\d+)\\)`))!
        .slice(1)
        .map(Number);
    expect(ratio("--coin-face")).toEqual([COIN_VIEW.face, COIN_VIEW.width]);
    expect(ratio("--coin-thickness")).toEqual([COIN_VIEW.thickness, COIN_VIEW.width]);
  });

  it("額縁の 9分割の幅が、styles の --frame-slice と同じ", () => {
    const css = readFileSync("src/styles/app.css", "utf8");
    const slice = Number(css.match(/--frame-slice:\s*(\d+)/)![1]);
    expect(Object.values(ASSETS.frame.slice)).toEqual([slice, slice, slice, slice]);
  });
});
