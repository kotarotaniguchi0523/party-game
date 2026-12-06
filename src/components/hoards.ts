/**
 * 決まった形の金貨の山（トップ、札の両脇、盤面の足もと、ロビー）。描くのは Dressing.tsx の Hoard。
 * 部品のファイルに部品でない値を置くと、開発中の差し替え（Fast Refresh）がそのファイルを読み込み直しにするので、ここに分けた。
 *
 * どの山も、置くものの key（x と y から作る）は山の中で重ならない。積んだチップは、下から 0 度、右（正）、左（負）の順に
 * 互い違いに傾け、雑に積んだ山に見せる（test/coin-layout.test.ts で確かめる）。ほかの座標と傾きは、見た目で手で置いた数。
 */
import type { HoardItem } from "../client/coin-layout";

/** 決まった形の山に置くものの場所（金貨の直径が単位）。 */
const at = (x: number, y: number, rotation = 0) => ({ key: `${x},${y}`, x, y, rotation });
/** 飾りのチップの形（chip-layout.ts の CHIP_SHAPE と chipHeight。test/coin-layout.test.ts で確かめる）。 */
const CHIP_50 = { kind: "chip", denom: 50, w: 0.92, h: 0.58 } as const;
const CHIP_100 = { kind: "chip", denom: 100, w: 1, h: 0.64 } as const;
const CHIP_500 = { kind: "chip", denom: 500, w: 1.06, h: 0.71 } as const;

/** トップの金貨の山（片側）: 柱2本と、寝た金貨、立てかけた金貨。 */
export const TOP_HOARD: readonly HoardItem[] = [
  { kind: "pillar", n: 10, ...at(0.2, 0.25) },
  { kind: "pillar", n: 5, ...at(0.85, 0.08) },
  { kind: "coin", face: true, ...at(1.35, 0, -18) },
  { kind: "coin", ...at(1.7, -0.05, 12) },
];

/** トップの作る、入るの札の両脇の山（片側）: チップの山と金貨の柱、立てかけた金貨。札の後ろから端だけがのぞく。 */
export const EDGE_HOARD: readonly HoardItem[] = [
  { ...CHIP_500, ...at(0.35, 0) },
  { ...CHIP_500, ...at(0.37, 0.21, 5) },
  { ...CHIP_500, ...at(0.34, 0.42, -4) },
  { kind: "pillar", n: 9, ...at(0.95, 0.1) },
  { kind: "coin", face: true, ...at(0.4, 1.1, -20) },
];

/** 盤面の足もとの山（片側）: 金貨の柱と、チームの色のチップの山、寝た金貨と立てかけた金貨。どれも足もとは下の帯の後ろに隠れる（y が負）。 */
export const FOOT_HOARD: readonly HoardItem[] = [
  { kind: "pillar", n: 12, ...at(0.25, -0.4) },
  { ...CHIP_500, ...at(0.95, -0.5) },
  { ...CHIP_500, ...at(0.97, -0.29, 4) },
  { ...CHIP_500, ...at(0.94, -0.08, -3) },
  { kind: "pillar", n: 6, ...at(1.6, -0.45) },
  { kind: "coin", ...at(2.15, -0.3, 14) },
  { kind: "coin", face: true, ...at(2.5, -0.4, -16) },
];

/** ロビーのチームの札の右下の角の山: 金貨の小さな柱と寝た金貨、チームの色のチップを3枚。 */
export const LOBBY_HOARD: readonly HoardItem[] = [
  { kind: "pillar", n: 4, ...at(0.75, 0.05) },
  { kind: "coin", ...at(1.4, -0.1, 12) },
  { ...CHIP_50, ...at(2.15, -0.05) },
  { ...CHIP_100, ...at(2.16, 0.12, 4) },
  { ...CHIP_500, ...at(2.14, 0.3, -3) },
];
