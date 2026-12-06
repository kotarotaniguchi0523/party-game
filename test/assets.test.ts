import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { CHIP_SHAPE, chipHeight, DENOMS } from "../src/client/chip-layout";
import { COIN_VIEW } from "../src/client/coin-layout";

/** WebP の幅と高さ（VP8X、VP8L、VP8 の見出しから）。 */
function webpSize(file: string) {
  const bytes = readFileSync(file);
  const chunk = bytes.toString("ascii", 12, 16);
  if (chunk === "VP8X") return { width: 1 + bytes.readUIntLE(24, 3), height: 1 + bytes.readUIntLE(27, 3) };
  if (chunk === "VP8L") {
    const bits = bytes.readUInt32LE(21);
    // 見出しの幅と高さは 14 ビットずつ詰めてあり、ビット演算で取り出す（WebP の決まり）
    // oxlint-disable-next-line eslint/no-bitwise
    return { width: 1 + (bits & 0x3f_ff), height: 1 + ((bits >> 14) & 0x3f_ff) };
  }
  // 上の2ビットは拡大の印なので、下の 14 ビットだけを読む
  // oxlint-disable-next-line eslint/no-bitwise
  return { width: bytes.readUInt16LE(26) & 0x3f_ff, height: bytes.readUInt16LE(28) & 0x3f_ff };
}

/** 斜めのチップの絵は幅 96px。高さは縁の厚みで決まる（chip-layout.ts の CHIP_SHAPE）。 */
const SIDE_WIDTH = 96;
const sideHeight = (denom: (typeof DENOMS)[number]) =>
  Math.round((SIDE_WIDTH * chipHeight(denom)) / CHIP_SHAPE[denom].size);

/**
 * src/assets の絵と、そのピクセルの大きさ。絵を描き直したら、ここと元の SVG（assets-src）を合わせる。
 * チップは真上から見た面（トレイ、飛ぶチップ）と、斜めの形（山。チームの色の地に重ねる）。
 * 金貨は真上から、斜めから、柱の1段（縦に繰り返す）。
 */
const SIZES: Record<string, [width: number, height: number]> = {
  ...Object.fromEntries(
    DENOMS.flatMap((denom) => [
      [`chip-${denom}`, [192, 192]],
      [`chip-${denom}-side`, [SIDE_WIDTH, sideHeight(denom)]],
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
  it("src/assets の絵がどれも一覧にある", () => {
    // Act
    const files = readdirSync("src/assets").filter((file) => file.endsWith(".webp"));

    // Assert
    expect(files.map((file) => path.basename(file, ".webp")).toSorted()).toEqual(Object.keys(SIZES).toSorted());
  });

  it.for(Object.entries(SIZES))("絵の大きさが書いてあるとおり: %s", ([name, [width, height]]) => {
    // Act
    const size = webpSize(`src/assets/${name}.webp`);

    // Assert
    expect(size).toEqual({ width, height });
  });

  it("styles が指す絵が、どれも src/assets にある", () => {
    // Arrange
    const css = readFileSync("src/styles/app.css", "utf8");

    // Act
    const names = [...css.matchAll(/url\("\.\.\/assets\/(?<name>[\w-]+)\.webp"\)/gu)].map(
      (match) => match.groups!.name!,
    );

    // Assert
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((name) => !Object.hasOwn(SIZES, name))).toEqual([]);
  });

  it.for(DENOMS)("斜めのチップ %i の絵（元の SVG）の縦横の比が、置き方の計算（CHIP_SHAPE）と同じ", (denom) => {
    // Arrange
    const svg = readFileSync(`assets-src/chip-${denom}-side.svg`, "utf8");

    // Act
    const [width, height] = /viewBox="(?<box>[^"]+)"/u.exec(svg)!.groups!.box!.split(" ").slice(2).map(Number);

    // Assert
    expect(height! / width!).toBeCloseTo(chipHeight(denom) / CHIP_SHAPE[denom].size, 3);
  });

  it("金貨: 柱の上の面の楕円の高さの半分が、厚みのちょうど2枚分", () => {
    // Act
    const half = COIN_VIEW.face / 2;

    // Assert
    expect(half).toBe(2 * COIN_VIEW.thickness);
  });

  it.for([
    { name: "--coin-face", ratio: [COIN_VIEW.face, COIN_VIEW.width] },
    { name: "--coin-thickness", ratio: [COIN_VIEW.thickness, COIN_VIEW.width] },
  ])("金貨: styles の $name の比が絵と同じ", ({ name, ratio }) => {
    // Arrange
    const css = readFileSync("src/styles/app.css", "utf8");

    // Act
    const found = new RegExp(`${name}:\\s*calc\\(var\\(--coin\\) \\* (\\d+) / (\\d+)\\)`, "u")
      .exec(css)!
      .slice(1)
      .map(Number);

    // Assert
    expect(found).toEqual(ratio);
  });

  it("金貨: 斜めから見た1枚（.pile-coin と .hoard-coin）の縦横の比は coin-tilt の絵の比", () => {
    // Arrange
    const css = readFileSync("src/styles/app.css", "utf8");

    // Act
    const [, w, h] = /\.hoard-coin \{\s*aspect-ratio: (?<w>\d+) \/ (?<h>\d+);/u.exec(css)!.map(Number);

    // Assert
    expect([w, h]).toEqual([COIN_VIEW.width, COIN_VIEW.face + COIN_VIEW.thickness]);
  });
});
