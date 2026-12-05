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
import { Assets, Particle, ParticleContainer, type Texture } from "pixi.js";
import { ASSETS } from "../assets";
import type { WinTier } from "../atoms";
import type { Scene } from "./runner";
import { openStage } from "./stage";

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
const JACKPOT_TINTS = [0xffffff, 0xff8ad8, 0x8ae8ff, 0xfff27a];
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
/** 着いた音を鳴らす間隔の下限（ミリ秒）。 */
const CLINK_MS = 70;

type Coin = {
  p: Particle;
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
  const stage = await openStage(host, ASSETS.coin.url);
  const { app, texture } = stage;
  // 1つの層の粒は同じ絵しか使えないので、寝た金貨は別の層に移す
  const tilted = await Assets.load<Texture>(ASSETS.coinTilt.url);
  const { count, burst, flow } = TIER[tier];
  const layerOf = (tex: Texture) =>
    app.stage.addChild(
      new ParticleContainer<Particle>({
        texture: tex,
        dynamicProperties: { position: true, rotation: true, vertex: true, color: true },
      }),
    );
  const heapLayer = layerOf(tilted);
  const layer = layerOf(texture);

  const { width, height } = app.screen;
  const floor = height - 10;
  const heap = new Float32Array(Math.ceil(width / COLUMN_PX) + 1);
  const origins = target.origins.length > 0 ? target.origins : [{ x: width / 2, y: height / 2 }];
  const coins: Coin[] = Array.from({ length: count }, (_, i) => {
    const origin = origins[i % origins.length]!;
    const size = (COIN_PX * (0.8 + Math.random() * 0.4)) / texture.width;
    // 見出しの下の端まで届く速さを上限にする
    const reach = Math.sqrt(2 * GRAVITY * Math.max(40, origin.y - target.ceiling));
    const p = new Particle({
      texture,
      anchorX: 0.5,
      anchorY: 0.5,
      x: origin.x + (Math.random() - 0.5) * 40,
      y: origin.y,
      scaleX: size,
      scaleY: size,
      alpha: 0,
      tint: tier === "jackpot" ? JACKPOT_TINTS[i % JACKPOT_TINTS.length] : 0xffffff,
    });
    return {
      p,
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
  layer.addParticle(...coins.map((coin) => coin.p));

  let elapsed = 0;
  let arrived = 0;
  let flowing = false;
  let lastClink = -Infinity;

  /** まだ流れ込んでいないコインを、`start` から `spread` ミリ秒に散らして流れ込ませる。 */
  const depart = (start: number, spread: number, fly: number) => {
    const waiting = coins.filter((coin) => coin.departAt === Infinity || coin.departAt > start + spread);
    waiting.forEach((coin, i) => {
      coin.departAt = start + (i / waiting.length) * spread;
      coin.fly = fly;
    });
  };

  const fall = (coin: Coin, ms: number) => {
    const { p } = coin;
    coin.vy += GRAVITY * ms;
    p.x += coin.vx * ms;
    p.y += coin.vy * ms;
    if (p.x < 8 || p.x > width - 8) {
      coin.vx = -coin.vx;
      p.x = Math.min(width - 8, Math.max(8, p.x));
    }
    const column = Math.round(p.x / COLUMN_PX);
    const rest = floor - heap[column]!;
    if (p.y < rest || coin.vy < 0) {
      coin.spin += coin.turn * ms;
      p.scaleX = coin.size * Math.cos(coin.spin);
      p.scaleY = coin.size;
      return;
    }
    p.y = rest;
    if (!coin.bounced) {
      coin.bounced = true;
      coin.vy *= -0.3;
      coin.vx *= 0.4;
      return;
    }
    // 寝かせて山に積む（斜めから見た絵に替える）。隣の列にも少し盛って、なだらかな山にする
    coin.landed = true;
    layer.removeParticle(p);
    p.texture = tilted;
    heapLayer.addParticle(p);
    coin.layer = heapLayer;
    p.scaleX = p.scaleY = coin.size;
    p.rotation = (Math.random() - 0.5) * 0.5;
    for (const [offset, depth] of [
      [0, LAYER_PX],
      [-1, LAYER_PX / 2],
      [1, LAYER_PX / 2],
      [-2, LAYER_PX / 4],
      [2, LAYER_PX / 4],
    ] as const) {
      if (column + offset >= 0 && column + offset < heap.length) heap[column + offset]! += depth;
    }
  };

  const flyIn = (coin: Coin) => {
    const { p } = coin;
    coin.from ??= { x: p.x, y: p.y };
    const t = Math.min(1, (elapsed - coin.departAt) / coin.fly);
    const e = t * t;
    const { from } = coin;
    const control = { x: from.x, y: (from.y + target.hand.y) / 2 };
    p.x = (1 - e) ** 2 * from.x + 2 * (1 - e) * e * control.x + e * e * target.hand.x;
    p.y = (1 - e) ** 2 * from.y + 2 * (1 - e) * e * control.y + e * e * target.hand.y;
    p.scaleX = p.scaleY = coin.size * (1 - 0.4 * e);
    p.rotation = 0;
    if (t < 1) return;
    coin.arrived = true;
    p.alpha = 0;
    arrived++;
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
        coin.layer.removeParticle(coin.p);
        coins.splice(coins.indexOf(coin), 1);
      }
      if (arrived > 0) target.credit(arrived / coins.length);
    }
    if (!flowing && (coins.every((coin) => coin.landed) || elapsed > burst + FALL_MAX_MS)) {
      flowing = true;
      depart(elapsed + PILE_MS, flow, FLY_MS);
    }
    for (const coin of coins) {
      if (coin.arrived || elapsed < coin.at) continue;
      coin.p.alpha = 1;
      if (elapsed >= coin.departAt) flyIn(coin);
      else if (!coin.landed) fall(coin, ms);
    }
    return arrived < coins.length;
  };

  const info = { particles: count, kept: count, renderer: stage.renderer };
  return {
    info,
    play: (done) => stage.run(step, done),
    finish: () => {
      // 早送り: 残りを一度に流れ込ませる
      flowing = true;
      for (const coin of coins) coin.at = Math.min(coin.at, elapsed);
      depart(elapsed, RUSH_SPREAD_MS, RUSH_FLY_MS);
    },
    destroy: () => {
      info.kept = coins.length;
      stage.destroy();
    },
  };
}
