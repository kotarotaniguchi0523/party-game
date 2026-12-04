/**
 * 結果発表のコインの雨（PixiJS）。このファイルは演出を出すときに `import()` で遅れて読み込み、最初の JS に入れない。
 * 当たったカードの位置から噴き出す分と、画面の上から降る分を1枚の canvas に描き、下で跳ねてから消える。
 */
import { Application, Particle, ParticleContainer, Texture } from "pixi.js";
import type { WinTier } from "../atoms";

type Tier = Exclude<WinTier, "none">;
/** 画面に出す枚数と長さ。実際の枚数には比例させない（要件の「演出の仕様」）。 */
const PLAN: Record<Tier, { count: number; seconds: number }> = {
  small: { count: 40, seconds: 1.8 },
  medium: { count: 150, seconds: 2.8 },
  large: { count: 420, seconds: 4 },
  jackpot: { count: 420, seconds: 4.5 },
};
const JACKPOT_TINTS = [0xffffff, 0xff8ad8, 0x8ae8ff, 0xfff27a];
const GRAVITY = 0.45;
/** 1コマがこれより遅ければ、残りの枚数を半分にする。 */
const SLOW_FRAME_MS = 24;

type Coin = { p: Particle; vx: number; vy: number; spin: number; turn: number; delay: number; bounced: boolean };

function coinTexture() {
  const size = 48;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d")!;
  const r = size / 2;
  const face = g.createRadialGradient(r * 0.7, r * 0.6, 2, r, r, r);
  face.addColorStop(0, "#fff6c2");
  face.addColorStop(0.45, "#f7c948");
  face.addColorStop(1, "#b8860b");
  g.fillStyle = face;
  g.beginPath();
  g.arc(r, r, r - 1, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = "#8a6206";
  g.lineWidth = 2;
  g.beginPath();
  g.arc(r, r, r * 0.68, 0, Math.PI * 2);
  g.stroke();
  return Texture.from(canvas, true);
}

export type CoinRain = { skip: () => void; destroy: () => void };

export async function rainCoins(host: HTMLElement, tier: Tier, origins: { x: number; y: number }[]): Promise<CoinRain> {
  const app = new Application();
  await app.init({
    resizeTo: window,
    backgroundAlpha: 0,
    antialias: false,
    autoDensity: true,
    resolution: Math.min(devicePixelRatio, 2),
  });
  host.appendChild(app.canvas);

  const texture = coinTexture();
  const layer = new ParticleContainer<Particle>({
    texture,
    dynamicProperties: { position: true, rotation: true, vertex: true, color: true },
  });
  app.stage.addChild(layer);

  const { width, height } = app.screen;
  const { count, seconds } = PLAN[tier];
  const coins: Coin[] = [];
  for (let i = 0; i < count; i++) {
    const origin = origins.length > 0 && i % 5 < 2 ? origins[i % origins.length] : undefined;
    const p = new Particle({
      texture,
      anchorX: 0.5,
      anchorY: 0.5,
      x: origin ? origin.x : Math.random() * width,
      y: origin ? origin.y : -30 - Math.random() * 60,
      scaleX: 0.4 + Math.random() * 0.25,
      scaleY: 0.4 + Math.random() * 0.25,
      alpha: 0,
      tint: tier === "jackpot" ? JACKPOT_TINTS[i % JACKPOT_TINTS.length] : 0xffffff,
    });
    coins.push({
      p,
      vx: origin ? (Math.random() - 0.5) * 9 : (Math.random() - 0.5) * 1.5,
      vy: origin ? -9 - Math.random() * 9 : 1 + Math.random() * 3,
      spin: Math.random() * Math.PI,
      turn: 0.15 + Math.random() * 0.25,
      // 噴き出す分は先に、降る分は前の3分の1に散らして出す。結果の文字を長く隠さないため
      delay: origin ? Math.random() * 300 : Math.random() * seconds * 330,
      bounced: false,
    });
  }
  layer.addParticle(...coins.map((coin) => coin.p));

  let elapsed = 0;
  let end = seconds * 1000;
  let live = count;
  let frames = 0;
  let slowMs = 0;
  const tick = () => {
    const dt = app.ticker.deltaTime;
    elapsed += app.ticker.elapsedMS;
    // 重い端末では枚数を減らす
    frames++;
    slowMs += app.ticker.elapsedMS;
    if (frames === 20) {
      if (slowMs / frames > SLOW_FRAME_MS && live > 20) {
        live = Math.floor(live / 2);
        for (const coin of coins.slice(live)) coin.p.alpha = 0;
      }
      frames = 0;
      slowMs = 0;
    }
    const fade = Math.min(1, Math.max(0, (end - elapsed) / 500));
    for (let i = 0; i < live; i++) {
      const coin = coins[i]!;
      if (elapsed < coin.delay) continue;
      const { p } = coin;
      coin.vy += GRAVITY * dt;
      p.x += coin.vx * dt;
      p.y += coin.vy * dt;
      if (p.y > height - 12 && coin.vy > 0) {
        p.y = height - 12;
        coin.vy *= coin.bounced ? 0 : -0.4;
        coin.vx *= 0.6;
        coin.bounced = true;
      }
      // 横に縮めて回って見せる
      coin.spin += coin.turn * dt;
      p.scaleX = p.scaleY * Math.cos(coin.spin);
      p.rotation = coin.vx * 0.05;
      p.alpha = fade;
    }
    if (elapsed >= end) destroy();
  };
  app.ticker.add(tick);

  let destroyed = false;
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    app.ticker.remove(tick);
    app.destroy({ removeView: true }, { children: true });
    // シェーダーが外れてから、自分で作ったテクスチャを捨てる
    texture.destroy(true);
  }
  return {
    // 早送り: 残り0.5秒にして消していく
    skip: () => {
      end = Math.min(end, elapsed + 500);
    },
    destroy,
  };
}
