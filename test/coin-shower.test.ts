/**
 * 結果発表の当たりの演出（src/client/effects/hit.ts の coinShower）。canvas の代わりに FakeStage を渡し、
 * コマを進めて、粒の場所と、残高を数える知らせ（credit、clink）を確かめる。粒の動きは乱数で決まるので、
 * どの乱数でも成り立つこと（範囲、順、時間の上限と下限）を確かめる。
 */
import type { Particle, ParticleContainer } from "pixi.js";
import { describe, expect, it } from "vite-plus/test";
import type { WinTier } from "../src/client/atoms";
import { coinShower } from "../src/client/effects/hit";
import type { HitTarget } from "../src/client/effects/hit";
import { FakeStage } from "./fakes";
import { asIs } from "./fixtures";

type Tier = Exclude<WinTier, "none">;
type Point = { x: number; y: number };
type Layer = ParticleContainer<Particle>;

const FRAME = 16;
const WIDTH = 390;
const HEIGHT = 844;
/** 画面の下の端から 10px 上が床。 */
const FLOOR = HEIGHT - 10;
const TEXTURE_PX = 64;
/** コインの直径は 26px の ±20%。 */
const COIN_MIN = (26 * 0.8) / TEXTURE_PX;
const COIN_MAX = (26 * 1.2) / TEXTURE_PX;
const TIERS = { small: 24, medium: 60, large: 130, jackpot: 180 } as const;
const BURST = { small: 250, medium: 400, large: 600, jackpot: 700 } as const;
const FLOW = { small: 500, medium: 700, large: 900, jackpot: 1100 } as const;

type Options = { tier?: Tier; origins?: Point[]; ceiling?: number; hand?: Point };

/** 演出を用意する（まだコマを進めていない）。届いた知らせは、届いたときの経過時間つきで残る。 */
function shower({
  tier = "small",
  origins = [{ x: 200, y: 600 }],
  ceiling = 300,
  hand = { x: 60, y: 700 },
}: Options = {}) {
  const stage = new FakeStage({ width: WIDTH, height: HEIGHT, textureWidth: TEXTURE_PX });
  const credits: { at: number; fraction: number }[] = [];
  const clinks: number[] = [];
  let elapsed = 0;
  const target: HitTarget = {
    origins,
    ceiling,
    hand,
    credit: (fraction) => {
      credits.push({ at: elapsed, fraction });
    },
    clink: () => {
      clinks.push(elapsed);
    },
  };
  const scene = coinShower(stage, tier, target);
  const [heap, flying] = stage.layers as [Layer, Layer];
  const coins = () => [...heap.particleChildren, ...flying.particleChildren];
  /** 1コマ進める。続くなら true。 */
  const step = (slow = false) => {
    elapsed += FRAME;
    return stage.parts!.step(FRAME, slow);
  };
  /** `done` になるまでコマを進める。 */
  const until = (done: () => boolean) => {
    for (let frame = 0; frame < 1000; frame += 1) {
      if (done()) return;
      step();
    }
    throw new Error("そうならない");
  };
  /** 終わるまでコマを進め、コマごとに `each` を呼ぶ。終わった経過時間を返す。 */
  const runOut = (each: () => void = asIs) => {
    for (let frame = 0; frame < 1000; frame += 1) {
      const going = step();
      each();
      if (!going) return elapsed;
    }
    throw new Error("終わらない");
  };
  return { stage, scene, credits, clinks, heap, flying, coins, step, until, runOut, elapsed: () => elapsed, hand };
}

describe("当たりの演出（coinShower）", () => {
  describe("噴き出す", () => {
    it.for(Object.entries(TIERS) as [Tier, number][])("%s の段階では %i 枚降らせる", ([tier, count]) => {
      // Act
      const { stage, coins } = shower({ tier });

      // Assert
      expect(stage.parts!.particles).toBe(count);
      expect(coins()).toHaveLength(count);
      expect(stage.parts!.kept()).toBe(count);
    });

    it("当たったカードの真ん中から、順にかわるがわる噴き出す（横は ±20px に散らす）", () => {
      // Arrange
      const origins = [
        { x: 100, y: 500 },
        { x: 300, y: 650 },
      ];

      // Act
      const { flying } = shower({ origins, ceiling: 100 });

      // Assert
      const placed = flying.particleChildren.map((coin, i) => ({ coin, origin: origins[i % 2]! }));

      expect(placed.every(({ coin, origin }) => coin.y === origin.y)).toBe(true);
      expect(placed.every(({ coin, origin }) => Math.abs(coin.x - origin.x) <= 20)).toBe(true);
      expect(placed.every(({ coin }) => coin.alpha === 0)).toBe(true);
    });

    it("当たったカードの場所がわからなければ、画面の真ん中から噴き出す", () => {
      // Act
      const { flying } = shower({ origins: [], ceiling: 100 });

      // Assert
      expect(flying.particleChildren.every((coin) => coin.y === HEIGHT / 2)).toBe(true);
      expect(flying.particleChildren.every((coin) => Math.abs(coin.x - WIDTH / 2) <= 20)).toBe(true);
    });

    it.for(Object.keys(BURST) as Tier[])("%s の段階では、噴き出す長さのあいだに少しずつ全部が出る", (tier) => {
      // Arrange
      const { coins, step, until, elapsed } = shower({ tier });

      // Act
      step();
      const first = coins().filter((coin) => coin.alpha === 1).length;
      until(() => elapsed() >= BURST[tier]);

      // Assert
      expect(first).toBe(Math.floor((FRAME * TIERS[tier]) / BURST[tier]) + 1);
      expect(coins().every((coin) => coin.alpha === 1)).toBe(true);
    });

    it("大当たり（jackpot）のコインだけ、4つの色をかわるがわる付ける", () => {
      // Act
      const tints = (tier: Tier) => shower({ tier }).flying.particleChildren.map((coin) => coin.tint);

      // Assert
      expect(tints("jackpot").slice(0, 5)).toEqual([0xff_ff_ff, 0xff_8a_d8, 0x8a_e8_ff, 0xff_f2_7a, 0xff_ff_ff]);
      expect(new Set(tints("large"))).toEqual(new Set([0xff_ff_ff]));
    });

    it("コインの直径は 26px の ±20%（絵の大きさによらない）", () => {
      // Arrange
      const { flying } = shower({ tier: "jackpot" });

      // Act
      const sizes = flying.particleChildren.map((coin) => coin.scaleY);

      // Assert
      expect(sizes.every((size) => size >= COIN_MIN && size <= COIN_MAX)).toBe(true);
    });
  });

  describe("落ちて積もる", () => {
    it.for(Object.keys(TIERS) as Tier[])(
      "%s: 見出しの下の端より上に上げず、床より下にも、画面の端から 8px より外にも出さない",
      (tier) => {
        // Arrange
        const { coins, runOut } = shower({ tier, ceiling: 300, hand: { x: 60, y: 700 } });
        const seen = { top: Number.POSITIVE_INFINITY, bottom: 0, left: Number.POSITIVE_INFINITY, right: 0 };

        // Act
        runOut(() => {
          for (const coin of coins().filter((each) => each.alpha > 0)) {
            seen.top = Math.min(seen.top, coin.y);
            seen.bottom = Math.max(seen.bottom, coin.y);
            seen.left = Math.min(seen.left, coin.x);
            seen.right = Math.max(seen.right, coin.x);
          }
        });

        // Assert
        expect(seen.top).toBeGreaterThanOrEqual(300);
        expect(seen.bottom).toBeLessThanOrEqual(FLOOR);
        expect(seen.left).toBeGreaterThanOrEqual(8);
        expect(seen.right).toBeLessThanOrEqual(WIDTH - 8);
      },
    );

    it("見出しのすぐ下のカードからでも、40px までは噴き上げる", () => {
      // Arrange
      const { coins, runOut } = shower({ tier: "large", origins: [{ x: 200, y: 600 }], ceiling: 590 });
      let top = Number.POSITIVE_INFINITY;

      // Act
      runOut(() => {
        top = Math.min(top, ...coins().map((coin) => coin.y));
      });

      // Assert
      expect(top).toBeGreaterThanOrEqual(600 - 40);
      expect(top).toBeLessThan(590);
    });

    it("床で一度だけ跳ねてから、斜めから見た絵の層に移して、回さずに寝かせる", () => {
      // Arrange
      const { stage, heap, flying, until } = shower({ tier: "medium", origins: [{ x: 200, y: 700 }], ceiling: 600 });

      // Act
      until(() => flying.particleChildren.length === 0);

      // Assert
      expect(heap.particleChildren).toHaveLength(TIERS.medium);
      expect(heap.particleChildren.every((coin) => coin.texture === stage.textures[1])).toBe(true);
      expect(heap.particleChildren.every((coin) => coin.scaleX === coin.scaleY)).toBe(true);
      expect(heap.particleChildren.every((coin) => Math.abs(coin.rotation) <= 0.25)).toBe(true);
    });

    it("同じ所に落ちたコインは、前のコインの上に積もる（山になる）", () => {
      // Arrange
      const { heap, flying, until } = shower({ tier: "jackpot", origins: [{ x: 200, y: 700 }], ceiling: 650 });

      // Act
      until(() => flying.particleChildren.length === 0);

      // Assert
      const heights = heap.particleChildren.map((coin) => FLOOR - coin.y);

      expect(Math.min(...heights)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...heights)).toBeGreaterThan(4 * 5);
    });
  });

  describe("残高へ流れ込む", () => {
    it.for(Object.keys(TIERS) as Tier[])("%s: 着いた枚数の割合を増やしながら数え、全部着いたら終わる", (tier) => {
      // Arrange
      const { credits, runOut } = shower({ tier });

      // Act
      const ended = runOut();

      // Assert
      const fractions = credits.map((credit) => credit.fraction);

      expect(fractions).toHaveLength(TIERS[tier]);
      expect(fractions.every((fraction, i) => i === 0 || fraction > fractions[i - 1]!)).toBe(true);
      expect(fractions.at(-1)).toBe(1);
      expect(credits.at(-1)!.at).toBe(ended);
    });

    it.for(Object.keys(TIERS) as Tier[])("%s: 着いたコインは残高の場所で、小さくなって消える", (tier) => {
      // Arrange
      const { coins, runOut, hand } = shower({ tier });

      // Act
      runOut();

      // Assert
      const all = coins();

      expect(all.every((coin) => coin.alpha === 0)).toBe(true);
      expect(all.every((coin) => Math.abs(coin.x - hand.x) < 1e-9 && Math.abs(coin.y - hand.y) < 1e-9)).toBe(true);
      expect(all.every((coin) => coin.scaleX >= COIN_MIN * 0.6 - 1e-9 && coin.scaleX <= COIN_MAX * 0.6 + 1e-9)).toBe(
        true,
      );
      expect(all.every((coin) => coin.scaleY === coin.scaleX && coin.rotation === 0)).toBe(true);
    });

    it.for(Object.keys(TIERS) as Tier[])(
      "%s: 全部が寝てから 350ms 見せ、そこから流れ込む長さのうちに散らして、420ms ずつで飛ばす",
      (tier) => {
        // Arrange
        const { flying, until, credits, runOut, elapsed } = shower({
          tier,
          origins: [{ x: 200, y: 700 }],
          ceiling: 600,
        });
        until(() => flying.particleChildren.length === 0);
        const landed = elapsed();

        // Act
        const ended = runOut();

        // Assert
        const first = credits[0]!.at;

        expect(first).toBeGreaterThanOrEqual(landed + 350 + 420);
        expect(first).toBeLessThanOrEqual(landed + FRAME + 350 + 420 + FRAME);
        expect(ended).toBeGreaterThan(landed + 350 + FLOW[tier] * (1 - 2 / TIERS[tier]) + 420 - FRAME);
        expect(ended).toBeLessThanOrEqual(landed + FRAME + 350 + FLOW[tier] + 420 + FRAME);
      },
    );

    it.for(Object.keys(TIERS) as Tier[])("%s: 落ちきらなくても、噴き出し終えて 1.4 秒たったら流れ込む", (tier) => {
      // Arrange
      const { credits, runOut } = shower({ tier, origins: [{ x: 200, y: 830 }], ceiling: 0 });

      // Act
      runOut();

      // Assert
      expect(credits[0]!.at).toBeLessThanOrEqual(BURST[tier] + 1400 + FRAME + 350 + 420 + FRAME);
    });

    it("着いた音は 70ms 以上空けて鳴らす（最初の1枚では鳴らす）", () => {
      // Arrange
      const { clinks, credits, runOut } = shower({ tier: "jackpot" });

      // Act
      runOut();

      // Assert
      const gaps = clinks.slice(1).map((at, i) => at - clinks[i]!);

      expect(clinks[0]).toBe(credits[0]!.at);
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(70);
      expect(Math.min(...gaps)).toBeLessThan(70 + FRAME);
    });
  });

  describe("早送りと重い端末", () => {
    it.for(Object.keys(TIERS) as Tier[])(
      "%s: 早送りすると、まだ噴き出していないコインも出して、0.2 秒に散らして 0.26 秒で飛ばす",
      (tier) => {
        // Arrange
        const { scene, step, credits, runOut, elapsed } = shower({ tier });
        step();
        const at = elapsed();

        // Act
        scene.finish();
        const ended = runOut();

        // Assert
        expect(credits).toHaveLength(TIERS[tier]);
        expect(credits[0]!.at).toBeGreaterThanOrEqual(at + 260);
        expect(ended).toBeGreaterThan(at + 200 * (1 - 2 / TIERS[tier]) + 260 - FRAME);
        expect(ended).toBeLessThanOrEqual(at + 200 + 260 + FRAME);
      },
    );

    it("流れ込んでいる途中で早送りしても、もう飛んでいるコインはそのまま着かせる", () => {
      // Arrange
      const { scene, until, credits, runOut } = shower({ tier: "large" });
      until(() => credits.length >= 10);

      // Act
      scene.finish();
      runOut();

      // Assert
      expect(credits).toHaveLength(TIERS.large);
      expect(credits.at(-1)!.fraction).toBe(1);
    });

    it("重い端末では、まだ流れ込んでいないコインを半分にし、残りの枚数で数える", () => {
      // Arrange
      const { stage, step, coins, credits, runOut } = shower({ tier: "small" });

      // Act
      step(true);
      runOut();

      // Assert
      expect(stage.parts!.kept()).toBe(12);
      expect(coins()).toHaveLength(12);
      expect(credits).toHaveLength(12);
      expect(credits.at(-1)!.fraction).toBe(1);
    });

    it("残りが 20 枚までなら、重くても減らさない", () => {
      // Arrange
      const { stage, step } = shower({ tier: "small" });
      step(true);

      // Act
      step(true);

      // Assert
      expect(stage.parts!.kept()).toBe(12);
    });

    it("流れ込んでいる途中で減らしたら、着いた割合を残りの枚数で数え直して知らせる", () => {
      // Arrange
      const { stage, step, until, credits } = shower({ tier: "jackpot" });
      until(() => credits.length >= 3);

      const arrived = credits.length;

      // Act
      step(true);

      // Assert
      expect(stage.parts!.kept()).toBeLessThan(TIERS.jackpot);
      expect(credits[arrived]!.fraction).toBe(arrived / stage.parts!.kept());
    });
  });
});
