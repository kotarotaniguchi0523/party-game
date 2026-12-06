/**
 * 結果の画面とトップに飾る金貨の山の置き方（純粋な関数）。chip-layout.ts と同じく、決まった文字列（seed）から揺らぎを決めるので、
 * 同じ入力なら、いつも同じ置き方になる。atom には持たず、描くたびに計算する（計算は数十個の置き場所だけ）。
 *
 * 1. 端（画面の左か右の辺）に、金貨を高く積んだ柱を2〜3本立てる。奥の柱ほど高い。
 * 2. 柱の内側に、崩れて傾いた低い山と、寝た金貨、立てかけた金貨を散らす。
 * 3. 山が大きいときは、手前にチームの色のチップを積む（いちばん大きい山は2つ）。
 * 4. 大きさ（level）が大きいほど、柱が高く、散らばりが広い。
 *
 * 数と揺らぎの幅（test/coin-layout.test.ts で確かめる。見た目で決めた数）:
 * - 柱は大きさ 1〜2 で2本、3 からは3本。端から 0.15、0.66 ずつ（±0.05）。金貨は大きさ × 6 枚を奥から 24% ずつ減らし、±15%。
 * - 傾いた山は大きさと同じ数。柱の内側から 0.42 ずつ（+0〜0.1）、金貨 2〜5 枚（揺らぎがちょうど 1 なら 6 枚）を 14〜40 度。
 * - 金貨は 2 + 大きさ × 3 枚で、4枚に1枚を立てかける。端から 0.2 から傾いた山の先 0.5 まで、寝た金貨は ±18 度、立てかけた金貨は ±25 度。
 * - チップの山は大きさ 2〜3 で1つ（100）、4 からは2つ（500）。チップは縁の厚みずつ積み、±0.04、±4 度だけ揺らす。
 *
 * 長さの単位は金貨の直径。x は端から内へ（金貨の真ん中）、y は山の足もとから上へ。
 */
import { CHIP_SHAPE, chipHeight, noise, round } from "./chip-layout";
import type { Denom } from "./chip-layout";

/**
 * 金貨の絵の形（px）。幅、斜めから見た上の面の楕円の高さ、1枚の厚み。coin-tilt は高さ face + thickness、
 * coin-edge は高さ thickness（test/assets.test.ts で確かめる）。楕円の高さの半分は厚みのちょうど2枚分にしてあり、
 * coin-edge を縦に繰り返すと、継ぎ目が coin-tilt の下の辺と重なる（styles の .hoard-pillar）。
 */
export const COIN_VIEW = { width: 96, face: 40, thickness: 10 } as const;

/** 山の大きさの上限。 */
export const HOARD_MAX = 5;

/** 置くもの。金貨の柱（n 枚）、寝た金貨か立てかけた金貨（face）、チームの色のチップ（幅 w、高さ h）。 */
export type HoardItem = { key: string; x: number; y: number; rotation: number } & (
  | { kind: "pillar"; n: number }
  | { kind: "coin"; face?: boolean }
  | { kind: "chip"; denom: Denom; w: number; h: number }
);
/** 片側の山。`z` が大きいものほど奥で、先に描く（items はその順）。 */
export type Hoard = { items: (HoardItem & { z: number })[]; height: number };
/** n 枚の柱の高さ（金貨の直径が単位）。 */
export const pillarHeight = (n: number): number => (COIN_VIEW.face + n * COIN_VIEW.thickness) / COIN_VIEW.width;

/** 片側の山。`level` は 1〜HOARD_MAX（0 なら何も置かない）。 */
export function layoutHoard(seed: string, level: number): Hoard {
  const items: Hoard["items"] = [];
  if (level <= 0) return { items, height: 0 };
  const size = Math.min(HOARD_MAX, level);
  const rnd = (key: string) => noise(`${seed}:${key}`);

  // 1. 柱。奥（端に近い方）ほど高い
  const pillars = Math.min(3, 1 + Math.ceil(size / 2));
  const depth = [0.3, 0.12, 0.24];
  for (let i = 0; i < pillars; i++) {
    const key = `p${i}`;
    const [a, b] = rnd(key);
    items.push({
      key,
      kind: "pillar",
      n: Math.max(3, Math.round(size * 6 * (1 - i * 0.24) * (0.85 + 0.3 * a))),
      x: round(0.15 + i * 0.66 + (b - 0.5) * 0.1),
      y: depth[i]!,
      z: depth[i]!,
      rotation: 0,
    });
  }
  const inner = 0.15 + pillars * 0.66;

  // 2. 崩れて傾いた低い山と、散らばった金貨
  for (let i = 0; i < size; i++) {
    const key = `s${i}`;
    const [a, b] = rnd(key);
    items.push({
      key,
      kind: "pillar",
      n: 2 + Math.floor(a * 4),
      x: round(inner + i * 0.42 + b * 0.1),
      y: round(0.04 + 0.1 * b),
      z: round(0.04 + 0.1 * b),
      rotation: round(14 + 26 * a),
    });
  }
  const spread = inner + size * 0.42 + 0.5;
  for (let i = 0; i < 2 + size * 3; i++) {
    const key = `c${i}`;
    const [a, b] = rnd(key);
    const face = i % 4 === 3;
    const y = round(face ? 0.02 : -0.06 + 0.14 * b);
    items.push({
      key,
      kind: "coin",
      face,
      x: round(0.2 + a * (spread - 0.2)),
      y,
      z: y - 0.01,
      rotation: round(face ? (b - 0.5) * 50 : (b - 0.5) * 36),
    });
  }

  // 3. 手前のチップの山（チームの色）。大きい山は、柱の間にもう1つ積む
  const denom = size >= 4 ? 500 : 100;
  const { size: w, edge } = CHIP_SHAPE[denom];
  const h = round(chipHeight(denom));
  const stacks = size >= 4 ? 2 : size >= 2 ? 1 : 0;
  for (let stack = 0; stack < stacks; stack++) {
    const [a] = rnd(`chips${stack}`);
    const x = round(stack === 0 ? 0.45 + a * 0.3 : inner - 0.2 + a * 0.3);
    for (let i = 0; i < size + 1 - stack * 2; i++) {
      const key = `k${stack}:${i}`;
      const [, turn] = rnd(key);
      items.push({
        key,
        kind: "chip",
        denom,
        w,
        h,
        x: round(x + (turn - 0.5) * 0.08),
        y: round(-0.1 + stack * 0.05 + i * edge),
        z: -0.2 + stack * 0.05,
        rotation: round((turn - 0.5) * 8),
      });
    }
  }

  // 奥から描く。同じ奥行きなら置いた順（チップは下から）。並べ替えは順を保つ
  const sorted = items.toSorted((left, right) => right.z - left.z);
  const height = Math.max(...items.map((item) => item.y + (item.kind === "pillar" ? pillarHeight(item.n) : 1)));
  return { items: sorted, height: round(height) };
}
