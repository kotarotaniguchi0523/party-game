/**
 * 絵の一覧（名前 → URL、ピクセルの大きさ、9分割の幅）。
 *
 * 絵は src/assets に置き、ビルドで名前に中身のハッシュを付ける。public/_headers が /assets/* を1年キャッシュさせるので、
 * 名前の変わらない public/ に置くと、絵を差し替えても端末に届かないため。元の SVG は assets-src にあり、
 * scripts/render-assets.mjs で WebP にする。CSS からは styles の :root の --asset-* で同じファイルを指す。
 * 大きさと 9分割の幅が実際のファイルと styles に合っているかは test/assets.test.ts で確かめる。
 */
import { CHIP_SHAPE, DENOMS, FACE_RATIO, type Denom } from "./chip-layout";
import { COIN_VIEW } from "./coin-layout";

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
    /** 真上から見た面（トレイ、飛ぶチップ）。地は額面の色。 */
    face: asset(`chip-${denom}`, 192, 192),
    /** 斜め上から見た形（カードの上の山、飾りの山）。地は灰色の陰だけで、チームの色は tint で乗せる。 */
    side: asset(`chip-${denom}-side`, SIDE_WIDTH, sideHeight),
    /** 斜めの形のうち、チームの色を乗せるところ（CSS の mask）。1000 と 5000 は金の地の帯だけ。 */
    tint: asset(`chip-${denom}-tint`, SIDE_WIDTH, sideHeight),
  };
};

export const ASSETS = {
  chips: Object.fromEntries(DENOMS.map((denom) => [denom, chip(denom)])) as Record<Denom, ReturnType<typeof chip>>,
  /** 金貨。真上から（演出の粒、立てかけた金貨）、斜めから（寝た金貨、柱のいちばん上）、柱の1段（縦に繰り返す）。 */
  coin: asset("coin", COIN_VIEW.width, COIN_VIEW.width),
  coinTilt: asset("coin-tilt", COIN_VIEW.width, COIN_VIEW.face + COIN_VIEW.thickness),
  coinEdge: asset("coin-edge", COIN_VIEW.width, COIN_VIEW.thickness),
  frame: { ...asset("frame-gold", 120, 120), slice: { top: 40, right: 40, bottom: 40, left: 40 } } satisfies Frame,
  emblem: asset("emblem", 288, 288),
  crown: asset("crown", 192, 144),
  laurel: asset("laurel", 480, 300),
  /** 月桂樹の小枝（左側）。札とボタンの両脇。 */
  sprig: asset("sprig", 72, 113),
  /** 左上の角の幕（右は左右を反転する）と、シャンデリア。トップと最終結果。 */
  curtain: asset("curtain", 270, 450),
  chandelier: asset("chandelier", 240, 165),
  /** フェルトの織り目。上下左右がつながるので、敷き詰める。 */
  felt: asset("felt", 192, 192),
};
