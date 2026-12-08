/**
 * 結果の画面の下の受け皿（CoinSpill）に払い出す金貨の置き方と、積み上がる順（純粋な関数）。coin-layout.ts の山と同じく、
 * 決まった文字列（seed）から揺らぎを決めるので、同じ入力なら、いつも同じ置き方と順になる。
 *
 * 1. 手前の列に、金貨の柱を真ん中から左右へ 1 ずつ並べる（2 × 大きさ + 1 本）。奥の列は、その間に少し高く置く（2 × 大きさ - 2 本）。
 * 2. 柱の金貨は 4 + 大きさ × 4 枚で、真ん中から 1 離れるごとに 6% 減らし、±20% 揺らす。横には ±0.04 だけ揺らす。
 * 3. 払い出し口（真ん中の上）に近い柱から順に、STAGGER 秒ずつ遅らせて積み始め、1枚 PER_COIN 秒で積む。左右が同じ近さなら左から。
 * 4. 柱の手前に、寝た金貨を 2 + 大きさ × 2 枚、手前の列の端から端まで散らす（床の -0.12〜-0.02 に ±18 度）。
 *    柱を積み始めるあいだに、間を空けずに1枚ずつ落とす（1枚が落ちて止まるまで COIN_DROP 秒）。
 *
 * 長さの単位は金貨の直径。x は受け皿の真ん中から右へ（金貨の真ん中）、y は受け皿の床から上へ。時間の単位は秒。
 * 大きさが上がると、柱も金貨も増え、柱は高くなり、積み終わるまでの長さ（seconds）も延びる（test/spill-layout.test.ts で確かめる）。
 */
import { noise, round } from "./chip-layout";
import { HOARD_MAX, pillarHeight } from "./coin-layout";

/** 柱を積み始める間と、1枚を積む長さ（秒）。 */
const STAGGER = 0.14;
const PER_COIN = 0.035;
/** 奥の列の柱の床からの高さ。 */
const BACK_Y = 0.32;
/** 寝た金貨が上から落ちて止まるまでの長さ（秒）。styles の .spill-coin は、CoinSpill が渡すこの長さで動かす。 */
export const COIN_DROP = 0.5;

type Place = { key: string; x: number; y: number; at: number };
type Pillar = Place & { kind: "pillar"; n: number; grow: number };
/** 置くもの。`at` 秒に積み始める金貨の柱（n 枚を `grow` 秒で積む）か、`at` 秒に落ちてくる寝た金貨。 */
export type SpillItem = Pillar | (Place & { kind: "coin"; rotation: number });
/**
 * 受け皿の置き方。items は描く順（奥の列、手前の列、寝た金貨）。`height` は山の高さ、
 * `seconds` は注ぎ終わるまで（どの柱も積み終わり、どの寝た金貨も止まるまで）の長さ。
 */
export type Spill = { items: SpillItem[]; height: number; seconds: number };

/** 受け皿の置き方。`level` は 1〜HOARD_MAX（0 なら何も置かない）。 */
export function layoutSpill(seed: string, level: number): Spill {
  if (level <= 0) return { items: [], height: 0, seconds: 0 };
  const size = Math.min(HOARD_MAX, level);
  const rnd = (key: string) => noise(`${seed}:${key}`);

  // 1. 柱の場所（真ん中からの x と床からの y）。奥の列を先に描く
  const slots = [
    ...Array.from({ length: 2 * size - 2 }, (_, i) => ({ key: `b${i}`, slot: i - size + 1.5, y: BACK_Y })),
    ...Array.from({ length: 2 * size + 1 }, (_, i) => ({ key: `f${i}`, slot: i - size, y: 0 })),
  ];
  // 3. 積む順は、払い出し口に近い順。同じ近さの2本は同じ列の左右で、並べ替えは順を保つので左が先
  const order = slots.toSorted((left, right) => Math.abs(left.slot) - Math.abs(right.slot));
  const base = 4 + size * 4;
  const pillars = slots.map((place): Pillar => {
    const { key, slot, y } = place;
    const [a, b] = rnd(key);
    const n = Math.round(base * (1 - Math.abs(slot) * 0.06) * (0.8 + 0.4 * a));
    return {
      key,
      kind: "pillar",
      n,
      x: round(slot + (b - 0.5) * 0.08),
      y,
      at: round(order.indexOf(place) * STAGGER),
      grow: round(n * PER_COIN),
    };
  });

  // 4. 寝た金貨。柱を積み始めるあいだに1枚ずつ落とす
  const count = 2 + size * 2;
  const last = (slots.length - 1) * STAGGER;
  const coins = Array.from({ length: count }, (_, i): SpillItem => {
    const [a, b] = rnd(`c${i}`);
    // 傾きは奥行きと別の揺らぎにする（同じ揺らぎだと、奥の金貨ほど同じ向きに傾く）
    const [tilt] = rnd(`r${i}`);
    return {
      key: `c${i}`,
      kind: "coin",
      x: round((a - 0.5) * 2 * size),
      y: round(-0.12 + 0.1 * b),
      rotation: round((tilt - 0.5) * 36),
      at: round((i / count) * last),
    };
  });

  const height = Math.max(...pillars.map((item) => item.y + pillarHeight(item.n)));
  const seconds = Math.max(...pillars.map((item) => item.at + item.grow), ...coins.map((item) => item.at + COIN_DROP));
  return { items: [...pillars, ...coins], height: round(height), seconds: round(seconds) };
}
