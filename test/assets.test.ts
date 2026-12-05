import { readdirSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { describe, expect, it } from "vite-plus/test";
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

/** 斜めのチップの絵は幅 96px。高さは縁の厚みで決まる（chip-layout.ts の CHIP_SHAPE）。 */
const SIDE_WIDTH = 96;
const sideHeight = (denom: (typeof DENOMS)[number]) => {
  const { size, edge } = CHIP_SHAPE[denom];
  return Math.round((SIDE_WIDTH * (size * FACE_RATIO + edge)) / size);
};

/**
 * src/assets の絵と、そのピクセルの大きさ。絵を描き直したら、ここと元の SVG（assets-src）を合わせる。
 * チップは真上から見た面（トレイ、飛ぶチップ）、斜めの形（山）、斜めの形のうちチームの色を乗せるところ（CSS の mask）。
 * 金貨は真上から、斜めから、柱の1段（縦に繰り返す）。
 */
const SIZES: Record<string, [width: number, height: number]> = {
  ...Object.fromEntries(
    DENOMS.flatMap((denom) => [
      [`chip-${denom}`, [192, 192]],
      [`chip-${denom}-side`, [SIDE_WIDTH, sideHeight(denom)]],
      [`chip-${denom}-tint`, [SIDE_WIDTH, sideHeight(denom)]],
    ]),
  ),
  coin: [COIN_VIEW.width, COIN_VIEW.width],
  "coin-tilt": [COIN_VIEW.width, COIN_VIEW.face + COIN_VIEW.thickness],
  "coin-edge": [COIN_VIEW.width, COIN_VIEW.thickness],
  "frame-gold": [120, 120],
  mic: [96, 225],
  crown: [192, 144],
  laurel: [480, 300],
  sprig: [72, 113],
  curtain: [270, 450],
  chandelier: [240, 165],
  felt: [192, 192],
};

describe("絵", () => {
  it("src/assets の絵がどれも一覧にあり、大きさが書いてあるとおり", () => {
    const files = readdirSync("src/assets").filter((file) => file.endsWith(".webp"));
    expect(files.map((file) => basename(file, ".webp")).toSorted()).toEqual(Object.keys(SIZES).toSorted());
    for (const [name, [width, height]] of Object.entries(SIZES)) {
      expect({ name, ...webpSize(`src/assets/${name}.webp`) }).toEqual({ name, width, height });
    }
  });

  it("styles が指す絵が、どれも src/assets にある", () => {
    const css = readFileSync("src/styles/app.css", "utf8");
    for (const [, name] of css.matchAll(/url\("\.\.\/assets\/([\w-]+)\.webp"\)/g))
      expect(SIZES).toHaveProperty([name!]);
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
});
