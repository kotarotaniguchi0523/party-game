/**
 * 結果発表のコインの雨（PixiJS）。このファイルは演出を出すときに `import()` で遅れて読み込み、最初の JS に入れない。
 * 当たったカードの位置から噴き出す分と、画面の上から降る分を1枚の canvas に描き、下で跳ねてから消える。
 */
import { Application, Assets, Particle, ParticleContainer, type Texture } from "pixi.js";
import { ASSETS } from "../assets";
import type { WinTier } from "../atoms";

const JACKPOT_TINTS = [0xffffff, 0xff8ad8, 0x8ae8ff, 0xfff27a];
const GRAVITY = 0.45;
/** 1コマがこれより遅ければ、残りの枚数を半分にする。 */
const SLOW_FRAME_MS = 24;
/** コインの直径（px、拡大する前）。絵の大きさにかかわらず、この大きさから縮めて降らせる。 */
const COIN_PX = 48;

type Coin = { p: Particle; vx: number; vy: number; spin: number; turn: number; delay: number; bounced: boolean };

export type CoinRain = { skip: () => void; destroy: () => void };

/** `count` 枚を `seconds` 秒かけて降らせる。枚数と長さは段階ごとに CoinRain.tsx で決める。 */
export async function rainCoins(
  host: HTMLElement,
  tier: Exclude<WinTier, "none">,
  { count, seconds }: { count: number; seconds: number },
  origins: { x: number; y: number }[],
): Promise<CoinRain> {
  // コインの絵は Assets が持ち続け、次の演出でも使い回す
  const texture = await Assets.load<Texture>(ASSETS.coin.url);
  const scale = COIN_PX / texture.width;
  const app = new Application();
  await app.init({
    resizeTo: window,
    backgroundAlpha: 0,
    antialias: false,
    autoDensity: true,
    resolution: Math.min(devicePixelRatio, 2),
  });
  host.appendChild(app.canvas);

  const layer = new ParticleContainer<Particle>({
    texture,
    dynamicProperties: { position: true, rotation: true, vertex: true, color: true },
  });
  app.stage.addChild(layer);

  const { width, height } = app.screen;
  const coins: Coin[] = [];
  for (let i = 0; i < count; i++) {
    const origin = origins.length > 0 && i % 5 < 2 ? origins[i % origins.length] : undefined;
    const p = new Particle({
      texture,
      anchorX: 0.5,
      anchorY: 0.5,
      x: origin ? origin.x : Math.random() * width,
      y: origin ? origin.y : -30 - Math.random() * 60,
      scaleX: (0.4 + Math.random() * 0.25) * scale,
      scaleY: (0.4 + Math.random() * 0.25) * scale,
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
  let frames = 0;
  let slowMs = 0;
  const tick = () => {
    const dt = app.ticker.deltaTime;
    elapsed += app.ticker.elapsedMS;
    // 重い端末では枚数を減らす
    frames++;
    slowMs += app.ticker.elapsedMS;
    if (frames === 20) {
      if (slowMs / frames > SLOW_FRAME_MS && coins.length > 20) {
        const half = Math.floor(coins.length / 2);
        layer.removeParticles(half);
        coins.length = half;
      }
      frames = 0;
      slowMs = 0;
    }
    const fade = Math.min(1, Math.max(0, (end - elapsed) / 500));
    for (const coin of coins) {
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
  }
  return {
    // 早送り: 残り0.5秒にして消していく
    skip: () => {
      end = Math.min(end, elapsed + 500);
    },
    destroy,
  };
}
