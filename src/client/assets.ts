/**
 * 絵の一覧（名前 → URL、ピクセルの大きさ、9分割の幅）。
 *
 * 絵は src/assets に置き、ビルドで名前に中身のハッシュを付ける。public/_headers が /assets/* を1年キャッシュさせるので、
 * 名前の変わらない public/ に置くと、絵を差し替えても端末に届かないため。元の SVG は assets-src にあり、
 * scripts/render-assets.mjs で WebP にする。CSS からは styles の :root の --asset-* で同じファイルを指す。
 * 大きさと 9分割の幅が実際のファイルと styles に合っているかは test/assets.test.ts で確かめる。
 */
import { CHIP_SHAPE, DENOMS, FACE_RATIO, type Denom } from "./chip-layout";

type Asset = { url: string; width: number; height: number };
/** 9分割で伸ばす絵。四隅の幅（元の絵のピクセル）。PixiJS の NineSliceSprite の leftWidth などにそのまま渡す。 */
type Frame = Asset & { slice: { top: number; right: number; bottom: number; left: number } };

const urls = import.meta.glob<string>("../assets/*.webp", { eager: true, query: "?url", import: "default" });
const asset = (name: string, width: number, height: number): Asset => ({
  url: urls[`../assets/${name}.webp`]!,
  width,
  height,
});

/** 斜めのチップの絵は幅 96px。高さは縁の厚みで決まる（chip-layout.ts の CHIP_SHAPE）。 */
const SIDE_WIDTH = 96;
const chip = (denom: Denom) => {
  const { size, edge } = CHIP_SHAPE[denom];
  const sideHeight = Math.round((SIDE_WIDTH * (size * FACE_RATIO + edge)) / size);
  return {
    /** 真上から見た面（トレイ、飛ぶチップ）。 */
    face: asset(`chip-${denom}`, 192, 192),
    /** 斜め上から見た形（カードの上の山）。 */
    side: asset(`chip-${denom}-side`, SIDE_WIDTH, sideHeight),
    /** 斜めの形のうち、チームの色を乗せる溝だけ（CSS の mask）。 */
    stripe: asset(`chip-${denom}-stripe`, SIDE_WIDTH, sideHeight),
  };
};

export const ASSETS = {
  chips: Object.fromEntries(DENOMS.map((denom) => [denom, chip(denom)])) as Record<Denom, ReturnType<typeof chip>>,
  coin: asset("coin", 96, 96),
  frame: { ...asset("frame-gold", 120, 120), slice: { top: 40, right: 40, bottom: 40, left: 40 } } satisfies Frame,
  emblem: asset("emblem", 288, 288),
  crown: asset("crown", 192, 144),
  laurel: asset("laurel", 480, 300),
  /** フェルトの織り目。上下左右がつながるので、敷き詰める。 */
  felt: asset("felt", 192, 192),
};
