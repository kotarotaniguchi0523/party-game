/**
 * 最終結果の演出（PixiJS）。FinalResult.tsx が `import()` で遅れて読み込む。
 * 優勝チームのメンバーには、王冠の後ろから差す光と、紙吹雪とコインの雨。ほかのメンバーには、紙吹雪だけを少なく、ゆっくり降らせる。
 * 王冠が落ちてくる動きと月桂冠が開く動きは CSS（app.css の .winner[data-celebrate]）で、ここでは描かない。
 */
import { Container, Graphics, Particle, Texture } from "pixi.js";
import coinUrl from "../../assets/coin.webp";
import type { Scene } from "./runner";
import { openStage } from "./stage";
import type { EffectStage } from "./stage";

type Point = { x: number; y: number };

const CONFETTI_TINTS = [0xf2_c9_4c, 0xff_f3_b0, 0xd6_2f_3c, 0x2f_6b_d8, 0x8b_47_c8, 0xff_ff_ff, 0xe6_9f_00];
/** 優勝チームと、ほかのチーム。降らせる数、降らせ続ける長さ、全体の長さ（ミリ秒）。 */
const SHOW = {
  won: { coins: 60, confetti: 110, spawn: 2000, total: 3400 },
  lost: { coins: 0, confetti: 40, spawn: 1800, total: 2800 },
};
const RAYS = 14;
const FADE_MS = 400;
const RUSH_MS = 300;
const GRAVITY = 0.0012;

type Bit = {
  particle: Particle;
  vx: number;
  vy: number;
  sway: number;
  spin: number;
  turn: number;
  at: number;
  size: number;
};

export async function winnerScene(host: HTMLElement, who: { won: boolean; crown: Point }): Promise<Scene> {
  return celebration(await openStage(host, [coinUrl]), who);
}

/** `stage`（絵は金貨）に、最終結果の光と紙吹雪とコインを降らせる演出。 */
export function celebration(stage: EffectStage, { won, crown }: { won: boolean; crown: Point }): Scene {
  const [texture] = stage.textures as [Texture];
  const { width, height } = stage.screen;
  const show = won ? SHOW.won : SHOW.lost;

  // 王冠の後ろから差す光。図形は一度だけ作り、回すだけにする
  const rays = new Container({ x: crown.x, y: crown.y, alpha: 0, visible: won });
  const reach = Math.hypot(width, height);
  const wedges = new Graphics();
  for (let i = 0; i < RAYS; i++) {
    const a = (i / RAYS) * Math.PI * 2;
    const w = Math.PI / RAYS / 2;
    wedges.moveTo(0, 0).lineTo(Math.cos(a - w) * reach, Math.sin(a - w) * reach);
    wedges.lineTo(Math.cos(a + w) * reach, Math.sin(a + w) * reach).closePath();
  }
  // PixiJS の Graphics#fill（塗り）で、配列の fill ではない
  // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- PixiJS の Graphics#fill（塗り）で、配列の fill ではない（規則の誤検知）
  wedges.fill({ color: 0xff_f1_a8, alpha: 0.16 });
  wedges.blendMode = "add";
  rays.addChild(wedges);
  stage.root.addChild(rays);

  const bitsOf = (n: number, tex: Texture, make: (i: number) => Omit<Bit, "particle" | "at">) => {
    const layer = stage.particles(tex);
    const bits = Array.from({ length: n }, (_, i): Bit => {
      const bit = make(i);
      const particle = new Particle({
        texture: tex,
        anchorX: 0.5,
        anchorY: 0.5,
        x: Math.random() * width,
        y: -20 - Math.random() * 40,
        scaleX: bit.size,
        scaleY: bit.size,
        tint: tex === texture ? 0xff_ff_ff : CONFETTI_TINTS[i % CONFETTI_TINTS.length],
      });
      return { ...bit, particle, at: Math.random() * show.spawn };
    });
    // 降り始める順に並べておく。重い端末で後ろの半分を捨てても、降っている粒は消えない
    bits.sort((a, b) => a.at - b.at);
    layer.addParticle(...bits.map((bit) => bit.particle));
    return { layer, bits };
  };
  const confetti = bitsOf(show.confetti, Texture.WHITE, () => ({
    vx: 0,
    vy: won ? 0.12 + Math.random() * 0.1 : 0.07 + Math.random() * 0.05,
    sway: Math.random() * Math.PI * 2,
    spin: Math.random() * Math.PI,
    turn: 0.006 + Math.random() * 0.01,
    size: 0.5 + Math.random() * 0.4,
  }));
  const coins = bitsOf(show.coins, texture, () => ({
    vx: (Math.random() - 0.5) * 0.1,
    vy: 0.1 + Math.random() * 0.2,
    sway: 0,
    spin: Math.random() * Math.PI,
    turn: 0.01 + Math.random() * 0.012,
    size: (22 + Math.random() * 10) / texture.width,
  }));
  const groups = [confetti, coins];
  const total = show.confetti + show.coins;

  let elapsed = 0;
  let end = show.total;
  const step = (ms: number, slow: boolean) => {
    elapsed += ms;
    const fade = Math.min(1, Math.max(0, (end - elapsed) / FADE_MS));
    rays.alpha = Math.min(1, elapsed / FADE_MS) * fade;
    rays.rotation += 0.00012 * ms;
    for (const group of groups) {
      // 重い端末では、まだ降り始めていない粒を、降り始めの遅い方から半分まで捨てる
      if (slow && group.bits.length > 20) {
        const now = elapsed;
        const waiting = group.bits.findIndex((bit) => bit.at > now);
        const keep = waiting === -1 ? group.bits.length : Math.max(waiting, Math.floor(group.bits.length / 2));
        group.layer.removeParticles(keep);
        group.bits.length = keep;
      }
      for (const bit of group.bits) {
        const { particle } = bit;
        if (elapsed < bit.at) {
          particle.alpha = 0;
        } else {
          if (group === coins) bit.vy += GRAVITY * ms;
          bit.sway += 0.004 * ms;
          particle.x += bit.vx * ms + (group === confetti ? Math.sin(bit.sway) * 0.6 : 0);
          particle.y += bit.vy * ms;
          bit.spin += bit.turn * ms;
          // 紙吹雪は細長く、ひらひら裏返る。コインは横に縮めて回る
          particle.scaleX = bit.size * Math.cos(bit.spin) * (group === confetti ? 6 : 1);
          particle.scaleY = bit.size * (group === confetti ? 12 : 1);
          particle.rotation = group === confetti ? Math.sin(bit.sway) * 0.6 : 0;
          particle.alpha = fade;
        }
      }
    }
    return elapsed < end;
  };

  return stage.scene({
    particles: total,
    step,
    // 早送り: すぐに薄くして消す
    finish: () => {
      end = Math.min(end, elapsed + RUSH_MS);
    },
    kept: () => confetti.bits.length + coins.bits.length,
  });
}
