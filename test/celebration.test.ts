/**
 * 最終結果の演出（src/client/effects/winner.ts の celebration）。canvas の代わりに FakeStage を渡し、コマを進めて、
 * 光と紙吹雪とコインの場所と見え方を確かめる。粒の動きは乱数で決まるので、どの乱数でも成り立つことを確かめる。
 */
import type { Container, Particle, ParticleContainer } from "pixi.js";
import { describe, expect, it } from "vite-plus/test";
import { celebration } from "../src/client/effects/winner";
import { FakeStage } from "./fakes";

const FRAME = 16;
const WIDTH = 390;
const HEIGHT = 844;
const TEXTURE_PX = 64;
const CROWN = { x: 195, y: 160 };
const CONFETTI_TINTS = new Set([0xf2_c9_4c, 0xff_f3_b0, 0xd6_2f_3c, 0x2f_6b_d8, 0x8b_47_c8, 0xff_ff_ff, 0xe6_9f_00]);
/** 優勝チームと、ほかのチーム。紙吹雪とコインの数、降らせ続ける長さ、全体の長さ。 */
const SHOW = {
  won: { confetti: 110, coins: 60, spawn: 2000, total: 3400 },
  lost: { confetti: 40, coins: 0, spawn: 1800, total: 2800 },
} as const;

type Layer = ParticleContainer<Particle>;

/** 演出を用意する（まだコマを進めていない）。 */
function celebrate(won: boolean) {
  const stage = new FakeStage({ width: WIDTH, height: HEIGHT, textures: 1, textureWidth: TEXTURE_PX });
  const scene = celebration(stage, { won, crown: CROWN });
  const [rays] = stage.root.children as [Container];
  const [confetti, coins] = stage.layers as [Layer, Layer];
  let elapsed = 0;
  /** 1コマ進める。続くなら true。 */
  const step = (slow = false) => {
    elapsed += FRAME;
    return stage.parts!.step(FRAME, slow);
  };
  /** 経過時間が `ms` になるまで進める。 */
  const until = (ms: number) => {
    const frames = Math.ceil((ms - elapsed) / FRAME);
    for (let frame = 0; frame < frames; frame += 1) step();
  };
  /** 終わるまで進め、終わった経過時間を返す。 */
  const runOut = () => {
    for (let frame = 0; frame < 1000; frame += 1) if (!step()) return elapsed;
    throw new Error("終わらない");
  };
  return { stage, scene, rays, confetti, coins, step, until, runOut, elapsed: () => elapsed };
}

describe("最終結果の演出（celebration）", () => {
  describe("降らせるもの", () => {
    it.for([
      [true, SHOW.won],
      [false, SHOW.lost],
    ] as const)("優勝 %s: 紙吹雪とコインの数", ([won, show]) => {
      // Act
      const { stage, confetti, coins } = celebrate(won);

      // Assert
      expect(confetti.particleChildren).toHaveLength(show.confetti);
      expect(coins.particleChildren).toHaveLength(show.coins);
      expect(stage.parts!.particles).toBe(show.confetti + show.coins);
      expect(stage.parts!.kept()).toBe(show.confetti + show.coins);
    });

    it("どれも画面の上の外の、横は画面の中から降り始める", () => {
      // Act
      const { confetti, coins } = celebrate(true);

      // Assert
      const all = [...confetti.particleChildren, ...coins.particleChildren];

      expect(all.every((bit) => bit.y <= -20 && bit.y >= -60)).toBe(true);
      expect(all.every((bit) => bit.x >= 0 && bit.x <= WIDTH)).toBe(true);
    });

    it("紙吹雪は7つの色、コインは絵のままの色", () => {
      // Act
      const { confetti, coins } = celebrate(true);

      // Assert
      const tints = new Set(confetti.particleChildren.map((bit) => bit.tint));

      expect([...tints].every((tint) => CONFETTI_TINTS.has(tint))).toBe(true);
      expect(tints.size).toBe(CONFETTI_TINTS.size);
      expect(new Set(coins.particleChildren.map((bit) => bit.tint))).toEqual(new Set([0xff_ff_ff]));
    });

    it.for([
      [true, SHOW.won.spawn],
      [false, SHOW.lost.spawn],
    ] as const)("優勝 %s: 降り始めるまでは見せず、%i ms のうちに全部が降り始める", ([won, spawn]) => {
      // Arrange
      const { confetti, coins, step, until } = celebrate(won);
      const all = () => [...confetti.particleChildren, ...coins.particleChildren];

      // Act
      step();
      const hidden = all().filter((bit) => bit.alpha === 0).length;
      until(spawn);

      // Assert
      expect(hidden).toBeGreaterThan(all().length / 2);
      expect(all().every((bit) => bit.alpha === 1)).toBe(true);
    });
  });

  describe("降り方", () => {
    it.for([
      [true, 0.12, 0.22],
      [false, 0.07, 0.12],
    ] as const)("優勝 %s: 紙吹雪は同じ速さ（%d〜%d px/ms）で落ち、細長くひらひら回る", ([won, slowest, fastest]) => {
      // Arrange
      const { confetti, until } = celebrate(won);
      until(2000);
      const before = confetti.particleChildren.map((bit) => bit.y);

      // Act
      until(2000 + 10 * FRAME);

      // Assert
      const speeds = confetti.particleChildren.map((bit, i) => (bit.y - before[i]!) / (10 * FRAME));

      expect(speeds.every((speed) => speed >= slowest - 1e-9 && speed <= fastest + 1e-9)).toBe(true);
      expect(confetti.particleChildren.every((bit) => bit.scaleY >= 0.5 * 12 && bit.scaleY <= 0.9 * 12)).toBe(true);
      expect(confetti.particleChildren.every((bit) => Math.abs(bit.scaleX) <= bit.scaleY / 2)).toBe(true);
      expect(confetti.particleChildren.every((bit) => Math.abs(bit.rotation) <= 0.6)).toBe(true);
    });

    it("コインは重さでだんだん速く落ち、22〜32px の大きさで横に縮めて回る", () => {
      // Arrange
      const { coins, until } = celebrate(true);
      until(2000);
      const first = coins.particleChildren.map((bit) => bit.y);
      until(2000 + 5 * FRAME);
      const second = coins.particleChildren.map((bit) => bit.y);

      // Act
      until(2000 + 10 * FRAME);

      // Assert
      const third = coins.particleChildren.map((bit) => bit.y);

      expect(third.every((y, i) => y - second[i]! > second[i]! - first[i]!)).toBe(true);
      expect(
        coins.particleChildren.every((bit) => bit.scaleY >= 22 / TEXTURE_PX && bit.scaleY <= 32 / TEXTURE_PX),
      ).toBe(true);
      expect(coins.particleChildren.every((bit) => Math.abs(bit.scaleX) <= bit.scaleY && bit.rotation === 0)).toBe(
        true,
      );
    });
  });

  describe("光と終わり", () => {
    it("優勝チームにだけ、王冠の後ろから光を差す", () => {
      // Act
      const shown = celebrate(true).rays;
      const others = celebrate(false).rays;

      // Assert
      expect([shown.visible, shown.x, shown.y]).toEqual([true, CROWN.x, CROWN.y]);
      expect(others.visible).toBe(false);
    });

    it("光は 0.4 秒で差し、ゆっくり回り、終わりの 0.4 秒で消える", () => {
      // Arrange
      const { rays, until } = celebrate(true);
      const alphaAt = (ms: number) => {
        until(ms);
        return rays.alpha;
      };

      // Act
      const alphas = [alphaAt(208), alphaAt(400), alphaAt(2992), alphaAt(3200)];

      // Assert
      expect(alphas).toEqual([208 / 400, 1, 1, 200 / 400]);
      expect(rays.rotation).toBeCloseTo(0.00012 * 3200);
    });

    it.for([
      [true, SHOW.won.total],
      [false, SHOW.lost.total],
    ] as const)("優勝 %s: %i ms で終わり、終わる前の 0.4 秒で薄くして消す", ([won, total]) => {
      // Arrange
      const { confetti, until, runOut, elapsed } = celebrate(won);
      until(total - 200);
      const fade = (total - elapsed()) / 400;
      const fading = confetti.particleChildren.map((bit) => bit.alpha);

      // Act
      const ended = runOut();

      // Assert
      expect(ended).toBe(Math.ceil(total / FRAME) * FRAME);
      expect(fade).toBeLessThan(1);
      expect(fading.every((alpha) => alpha === fade)).toBe(true);
      expect(confetti.particleChildren.every((bit) => bit.alpha === 0)).toBe(true);
    });

    it("早送りすると 0.3 秒で薄くして終わる", () => {
      // Arrange
      const { scene, until, runOut, confetti } = celebrate(true);
      until(1008);

      // Act
      scene.finish();
      const ended = runOut();

      // Assert
      expect(ended).toBe(Math.ceil((1008 + 300) / FRAME) * FRAME);
      expect(confetti.particleChildren.every((bit) => bit.alpha === 0)).toBe(true);
    });

    it("終わり近くで早送りしても、終わりは延ばさない", () => {
      // Arrange
      const { scene, until, runOut } = celebrate(true);
      until(3200);

      // Act
      scene.finish();
      const ended = runOut();

      // Assert
      expect(ended).toBe(Math.ceil(3400 / FRAME) * FRAME);
    });
  });

  describe("重い端末", () => {
    it("まだ降り始めていない粒を、降り始めの遅い方から半分まで捨てる", () => {
      // Arrange
      const { stage, confetti, coins, step } = celebrate(true);

      // Act
      step(true);

      // Assert
      expect(confetti.particleChildren).toHaveLength(55);
      expect(coins.particleChildren).toHaveLength(30);
      expect(stage.parts!.kept()).toBe(85);
    });

    it("降っている粒は捨てない（半分より多く降り始めていたら、まだの分だけ捨てる）", () => {
      // Arrange
      const { confetti, coins, until, step } = celebrate(true);
      until(1600);
      const falling = (layer: Layer) => layer.particleChildren.filter((bit) => bit.alpha > 0).length;

      // Act
      step(true);

      // Assert
      const after = [falling(confetti), falling(coins)];

      expect(after[0]).toBeGreaterThan(55);
      expect([confetti.particleChildren.length, coins.particleChildren.length]).toEqual(
        after.map((count, i) => Math.max(count, Math.floor([110, 60][i]! / 2))),
      );
    });

    it("全部が降り始めていたら、何も捨てない", () => {
      // Arrange
      const { confetti, coins, until, step } = celebrate(true);
      until(2016);

      // Act
      step(true);

      // Assert
      expect([confetti.particleChildren.length, coins.particleChildren.length]).toEqual([110, 60]);
    });

    it("20 粒までの群れは、重くても減らさない", () => {
      // Arrange
      const { confetti, step } = celebrate(false);
      step(true);

      // Act
      step(true);

      // Assert
      expect(confetti.particleChildren).toHaveLength(20);
    });
  });
});
