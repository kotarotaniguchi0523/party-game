/**
 * 結果発表の当たりの演出（PixiJS）。CoinRain.tsx が `import()` で遅れて読み込む。
 *
 * 1. 噴き出す: 当たったカードからコインが噴き出す。結果の見出しの下の端（ceiling）より上には上げない。
 * 2. 落ちる: 重さで落ち、画面の下で一度だけ跳ねる。
 * 3. 積もる: 画面の下に、落ちた順に山になって寝る。寝た金貨は斜めから見た絵（厚みが見える）に替える。
 * 4. 流れ込む: 山から順に、上の帯の自チームの残高（hand）へ飛んでいく。着いた枚数に合わせて `credit` で残高を数え上げる。
 *
 * 枚数と長さは演出の段階（WinTier）で決め、実際の額には比例させない（要件の「演出の仕様」）。
 */
import { Particle } from "pixi.js";
import type { ParticleContainer, Texture } from "pixi.js";
import coinUrl from "../../assets/coin.webp";
import coinTiltUrl from "../../assets/coin-tilt.webp";
import type { WinTier } from "../results";
import type { Scene } from "./runner";
import { openStage } from "./stage";
import type { EffectStage } from "./stage";

type Point = { x: number; y: number };
export type HitTarget = {
  /** 当たったカードの真ん中。 */
  origins: Point[];
  /** 結果の見出しの下の端。噴き出したコインはここより上に上げない（見出しを隠さない）。 */
  ceiling: number;
  /** 上の帯の自チームの残高。 */
  hand: Point;
  /** 残高へ着いた割合（0〜1）。増えるたびに呼ぶ。 */
  credit: (fraction: number) => void;
  /** コインが残高に着いた音。 */
  clink: () => void;
};

/** 段階ごとの枚数、噴き出す長さ、山から流れ込ませる長さ（ミリ秒）。 */
const TIER: Record<Exclude<WinTier, "none">, { count: number; burst: number; flow: number }> = {
  small: { count: 24, burst: 250, flow: 500 },
  medium: { count: 60, burst: 400, flow: 700 },
  large: { count: 130, burst: 600, flow: 900 },
  jackpot: { count: 180, burst: 700, flow: 1100 },
};
const JACKPOT_TINTS = [0xff_ff_ff, 0xff_8a_d8, 0x8a_e8_ff, 0xff_f2_7a];
/** 重さ（px/ms²）。 */
const GRAVITY = 0.0022;
/** 落ち始めからこれだけたったら、落ちきっていなくても流れ込ませる。 */
const FALL_MAX_MS = 1400;
/** 山を見せておく長さ。 */
const PILE_MS = 350;
/** 山から残高まで飛ぶ長さ。早送りのときは短くする。 */
const FLY_MS = 420;
const RUSH_FLY_MS = 260;
const RUSH_SPREAD_MS = 200;
/** コインの直径（px）。絵の大きさにかかわらず、この大きさにして降らせる。 */
const COIN_PX = 26;
/** 山の幅の刻み（px）と、寝たコイン1枚の厚み。 */
const COLUMN_PX = 10;
const LAYER_PX = 4;
/** 寝たコイン1枚で盛る山の高さ。着いた列（0）と、左右の隣の列（±1、±2）。 */
const HEAP_SPREAD = [
  [0, LAYER_PX],
  [-1, LAYER_PX / 2],
  [1, LAYER_PX / 2],
  [-2, LAYER_PX / 4],
  [2, LAYER_PX / 4],
] as const;
/** 着いた音を鳴らす間隔の下限（ミリ秒）。 */
const CLINK_MS = 70;

type Coin = {
  particle: Particle;
  /** いま入っている層（落ちている間は真上から、寝たら斜めから見た絵の層）。 */
  layer: ParticleContainer<Particle>;
  size: number;
  vx: number;
  vy: number;
  spin: number;
  turn: number;
  /** 噴き出す時刻。 */
  at: number;
  bounced: boolean;
  landed: boolean;
  /** 流れ込み始めた時刻と位置、飛ぶ長さ。 */
  departAt: number;
  from?: Point;
  fly: number;
  arrived: boolean;
};

export async function hitScene(host: HTMLElement, tier: Exclude<WinTier, "none">, target: HitTarget): Promise<Scene> {
  return coinShower(await openStage(host, [coinUrl, coinTiltUrl]), tier, target);
}

/** `stage`（絵は真上から見た金貨と、斜めから見た金貨の順）に、当たりのコインを降らせる演出。 */
export function coinShower(stage: EffectStage, tier: Exclude<WinTier, "none">, target: HitTarget): Scene {
  // 1つの層の粒は同じ絵しか使えないので、寝た金貨は別の層（斜めから見た絵）に移す
  const [texture, tilted] = stage.textures as [Texture, Texture];
  const { count, burst, flow } = TIER[tier];
  const heapLayer = stage.particles(tilted);
  const layer = stage.particles(texture);

  const { width, height } = stage.screen;
  const floor = height - 10;
  const heap = new Float32Array(Math.ceil(width / COLUMN_PX) + 1);
  const origins = target.origins.length > 0 ? target.origins : [{ x: width / 2, y: height / 2 }];
  const coins: Coin[] = Array.from({ length: count }, (_, i) => {
    const origin = origins[i % origins.length]!;
    const size = (COIN_PX * (0.8 + Math.random() * 0.4)) / texture.width;
    // 見出しの下の端まで届く速さを上限にする
    const reach = Math.sqrt(2 * GRAVITY * Math.max(40, origin.y - target.ceiling));
    const particle = new Particle({
      texture,
      anchorX: 0.5,
      anchorY: 0.5,
      x: origin.x + (Math.random() - 0.5) * 40,
      y: origin.y,
      scaleX: size,
      scaleY: size,
      alpha: 0,
      tint: tier === "jackpot" ? JACKPOT_TINTS[i % JACKPOT_TINTS.length] : 0xff_ff_ff,
    });
    return {
      particle,
      layer,
      size,
      vx: (Math.random() - 0.5) * 0.5,
      vy: -reach * (0.6 + Math.random() * 0.4),
      spin: Math.random() * Math.PI,
      turn: 0.008 + Math.random() * 0.012,
      at: (i / count) * burst,
      bounced: false,
      landed: false,
      departAt: Infinity,
      fly: FLY_MS,
      arrived: false,
    };
  });
  layer.addParticle(...coins.map((coin) => coin.particle));

  let elapsed = 0;
  let arrived = 0;
  let flowing = false;
  let lastClink = -Infinity;

  /** まだ流れ込んでいないコインを、`start` から `spread` ミリ秒に散らして流れ込ませる。 */
  const depart = (start: number, spread: number, fly: number) => {
    const waiting = coins.filter((coin) => coin.departAt === Infinity || coin.departAt > start + spread);
    for (const [i, coin] of waiting.entries()) {
      coin.departAt = start + (i / waiting.length) * spread;
      coin.fly = fly;
    }
  };

  /** 床で1度だけ跳ねる。上へ弱く返し、横の速さを落とす。 */
  const bounce = (coin: Coin) => {
    coin.bounced = true;
    coin.vy *= -0.3;
    coin.vx *= 0.4;
  };

  /** 寝かせて山に積む（斜めから見た絵に替える）。隣の列にも少し盛って、なだらかな山にする。 */
  const lieDown = (coin: Coin, column: number) => {
    const { particle } = coin;
    coin.landed = true;
    layer.removeParticle(particle);
    particle.texture = tilted;
    heapLayer.addParticle(particle);
    coin.layer = heapLayer;
    particle.scaleX = coin.size;
    particle.scaleY = coin.size;
    particle.rotation = (Math.random() - 0.5) * 0.5;
    for (const [offset, depth] of HEAP_SPREAD) {
      if (column + offset >= 0 && column + offset < heap.length) heap[column + offset]! += depth;
    }
  };

  const fall = (coin: Coin, ms: number) => {
    const { particle } = coin;
    coin.vy += GRAVITY * ms;
    particle.x += coin.vx * ms;
    particle.y += coin.vy * ms;
    // 画面の端から 8px で内向きに跳ね返す。端の外で噴き出して、もう内へ流れているコインは、端に置くだけで向きは変えない
    if (particle.x < 8) {
      coin.vx = Math.abs(coin.vx);
      particle.x = 8;
    } else if (particle.x > width - 8) {
      coin.vx = -Math.abs(coin.vx);
      particle.x = width - 8;
    }
    const column = Math.round(particle.x / COLUMN_PX);
    const rest = floor - heap[column]!;
    if (particle.y < rest || coin.vy < 0) {
      coin.spin += coin.turn * ms;
      particle.scaleX = coin.size * Math.cos(coin.spin);
      particle.scaleY = coin.size;
      return;
    }
    // 床（山の上）に着いた。1度目は跳ね、2度目は寝かせて山に積む
    particle.y = rest;
    if (coin.bounced) lieDown(coin, column);
    else bounce(coin);
  };

  const flyIn = (coin: Coin) => {
    const { particle } = coin;
    coin.from ??= { x: particle.x, y: particle.y };
    const { from } = coin;
    const t = Math.min(1, (elapsed - coin.departAt) / coin.fly);
    const eased = t * t;
    // 2次ベジェ曲線。曲がり方を決める点は、出た所の真上、残高との高さの中ほど（横は出た所のままなので、式が縮む）
    const midY = (from.y + target.hand.y) / 2;
    particle.x = from.x + (target.hand.x - from.x) * eased * eased;
    particle.y = (1 - eased) ** 2 * from.y + 2 * (1 - eased) * eased * midY + eased * eased * target.hand.y;
    particle.scaleX = coin.size * (1 - 0.4 * eased);
    particle.scaleY = particle.scaleX;
    particle.rotation = 0;
    if (t < 1) return;
    coin.arrived = true;
    particle.alpha = 0;
    arrived += 1;
    target.credit(arrived / coins.length);
    if (elapsed - lastClink >= CLINK_MS) {
      lastClink = elapsed;
      target.clink();
    }
  };

  const step = (ms: number, slow: boolean) => {
    elapsed += ms;
    // 重い端末では、まだ流れ込んでいないコインを半分にする（着いた割合は残りの枚数で数え直す）
    if (slow && coins.length - arrived > 20) {
      const dropped = coins
        .filter((coin) => !coin.arrived && !coin.from)
        .slice(-Math.floor((coins.length - arrived) / 2));
      for (const coin of dropped) {
        coin.layer.removeParticle(coin.particle);
        coins.splice(coins.indexOf(coin), 1);
      }
      if (arrived > 0) target.credit(arrived / coins.length);
    }
    if (!flowing && (coins.every((coin) => coin.landed) || elapsed > burst + FALL_MAX_MS)) {
      flowing = true;
      depart(elapsed + PILE_MS, flow, FLY_MS);
    }
    for (const coin of coins) {
      if (!coin.arrived && elapsed >= coin.at) {
        coin.particle.alpha = 1;
        if (elapsed >= coin.departAt) flyIn(coin);
        else if (!coin.landed) fall(coin, ms);
      }
    }
    return arrived < coins.length;
  };

  return stage.scene({
    particles: count,
    step,
    finish: () => {
      // 早送り: 残りを一度に流れ込ませる
      flowing = true;
      for (const coin of coins) coin.at = Math.min(coin.at, elapsed);
      depart(elapsed, RUSH_SPREAD_MS, RUSH_FLY_MS);
    },
    kept: () => coins.length,
  });
}
