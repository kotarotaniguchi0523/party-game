/**
 * 結果発表の当たりの演出（src/client/effects/hit.ts の coinShower）。canvas の代わりに FakeStage を渡し、
 * コマを進めて、粒の場所と、残高を数える知らせ（credit、clink）を確かめる。粒の動きは乱数で決まるので、
 * どの乱数でも成り立つこと（範囲、順、時間の上限と下限）を確かめる。
 */
import type { Particle, ParticleContainer } from "pixi.js";
import { describe, expect, it } from "vite-plus/test";
import type { WinTier } from "../src/client/results";
import { coinShower } from "../src/client/effects/hit";
import type { HitTarget } from "../src/client/effects/hit";
import { FakeStage } from "./fakes";
import { asIs, expectFills } from "./fixtures";

type Tier = Exclude<WinTier, "none">;
type Point = { x: number; y: number };
type Layer = ParticleContainer<Particle>;

const FRAME = 16;
const WIDTH = 390;
const HEIGHT = 844;
/** 画面の下の端から 10px 上が床。 */
const FLOOR = HEIGHT - 10;
const TEXTURE_PX = 64;
/** 重さ（px/ms²）。 */
const GRAVITY = 0.0022;
/** コインの直径は 26px の ±20%。 */
const COIN_MIN = (26 * 0.8) / TEXTURE_PX;
const COIN_MAX = (26 * 1.2) / TEXTURE_PX;
const TIERS = { small: 24, medium: 60, large: 130, jackpot: 180 } as const;
const BURST = { small: 250, medium: 400, large: 600, jackpot: 700 } as const;
const FLOW = { small: 500, medium: 700, large: 900, jackpot: 1100 } as const;

type Options = { tier?: Tier; origins?: Point[]; ceiling?: number; hand?: Point; frame?: number };

/** 演出を用意する（まだコマを進めていない）。届いた知らせは、届いたときの経過時間つきで残る。 */
function shower({
  tier = "small",
  origins = [{ x: 200, y: 600 }],
  ceiling = 300,
  hand = { x: 60, y: 700 },
  frame: frameMs = FRAME,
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
    elapsed += frameMs;
    return stage.parts!.step(frameMs, slow);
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

type Pose = { x: number; y: number; scaleX: number; scaleY: number; rotation: number; alpha: number; layer: Layer };
const poseIn =
  (layer: Layer) =>
  (coin: Particle): Pose => ({
    x: coin.x,
    y: coin.y,
    scaleX: coin.scaleX,
    scaleY: coin.scaleY,
    rotation: coin.rotation,
    alpha: coin.alpha,
    layer,
  });

/** コマごとに、コインの姿を残す（コインごとの列。`frames` コマ、または終わるまで）。 */
function film(run: ReturnType<typeof shower>, frames = 1000) {
  const { heap, flying, step } = run;
  const poses = new Map<Particle, Pose[]>();
  const shoot = () => {
    for (const layer of [heap, flying]) {
      for (const coin of layer.particleChildren) {
        const list = poses.get(coin) ?? [];
        list.push(poseIn(layer)(coin));
        poses.set(coin, list);
      }
    }
  };
  shoot();
  for (let frame = 0; frame < frames; frame += 1) {
    const going = step();
    shoot();
    if (!going) break;
  }
  return [...poses.values()];
}

/** 3コマの cos の値から、1コマに回る角度の cos（cos(θ-δ) + cos(θ+δ) = 2cosθ·cosδ）。真ん中が 0 に近いものは除く。 */
const turnsOf = (cosines: [number, number, number][]) =>
  cosines
    .filter(([, middle]) => Math.abs(middle) > 0.2)
    .map(([before, middle, after]) => (before + after) / (2 * middle));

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

    it("i 枚目は、噴き出す長さを枚数で割った i 倍の時刻のコマ（ちょうどの時刻も含む）から見せる", () => {
      // Arrange
      const { coins, step, elapsed } = shower({ tier: "medium" });
      const appear = Array.from({ length: TIERS.medium }, (_, i) => (i / TIERS.medium) * BURST.medium);

      // Act
      const seen = Array.from({ length: BURST.medium / FRAME + 1 }, () => {
        step();
        return [coins().filter((coin) => coin.alpha === 1).length, appear.filter((at) => at <= elapsed()).length];
      });

      // Assert
      expect(seen.every(([shown, due]) => shown === due)).toBe(true);
    });

    it("横の散らばりは、±20px の幅いっぱい", () => {
      // Act
      const { flying } = shower({ tier: "jackpot", origins: [{ x: 195, y: 600 }] });

      // Assert
      expectFills(
        flying.particleChildren.map((coin) => coin.x - 195),
        -20,
        20,
        4,
      );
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

  describe("動きの幅（乱数の幅いっぱいに散る）", () => {
    // 噴き出してからの3コマは、まだ床にも画面の端にも着かない
    const first = [1, 2].flatMap(() => {
      const run = shower({ tier: "jackpot", origins: [{ x: 195, y: 600 }], ceiling: 100 });
      return film(run, BURST.jackpot / FRAME + 4).map((poses) => {
        const shown = poses.findIndex((pose) => pose.alpha === 1);
        return [poses[shown - 1]!, ...poses.slice(shown, shown + 3)] as [Pose, Pose, Pose, Pose];
      });
    });
    const reach = Math.sqrt(2 * GRAVITY * (600 - 100));

    it("横に ±0.25 px/ms で流れ、見出しの下の端まで届く速さの 60〜100% で噴き上げ、重さで落ちる", () => {
      // Act
      const moves = first.map(([start, one, two, three]) => ({
        dx: [one.x - start.x, two.x - one.x, three.x - two.x],
        dy: [one.y - start.y, two.y - one.y, three.y - two.y],
      }));

      // Assert
      expect(moves.every(({ dx }) => Math.abs(dx[1]! - dx[0]!) < 1e-9 && Math.abs(dx[2]! - dx[0]!) < 1e-9)).toBe(true);
      expect(moves.every(({ dy }) => Math.abs(dy[2]! - dy[1]! - GRAVITY * FRAME * FRAME) < 1e-9)).toBe(true);

      expectFills(
        moves.map(({ dx }) => dx[0]! / FRAME),
        -0.25,
        0.25,
        0.05,
      );
      expectFills(
        moves.map(({ dy }) => dy[0]! / FRAME - GRAVITY * FRAME),
        -reach,
        -0.6 * reach,
        0.05 * reach,
      );
    });

    it("落ちるあいだは、表も裏も見せて、1ms に 0.008〜0.02 rad 回る", () => {
      // Act
      const widths = first.map(
        ([, ...poses]) => poses.map((pose) => pose.scaleX / pose.scaleY) as [number, number, number],
      );

      // Assert
      expectFills(
        widths.map(([firstWidth]) => firstWidth),
        -1,
        1,
        0.1,
      );
      expectFills(turnsOf(widths), Math.cos(0.02 * FRAME), Math.cos(0.008 * FRAME), 0.004);
    });
  });

  describe("床と画面の端", () => {
    /** 落ちているあいだ（真上から見た絵の層にいて、見えている）の姿。 */
    const falling = (poses: Pose[], flying: Layer) => poses.filter((pose) => pose.layer === flying && pose.alpha === 1);

    it("床で1回だけ跳ね上がってから寝る。1コマで動くのは、見出しの下の端から床まで落ちた速さまで", () => {
      // Arrange
      const run = shower({ tier: "medium", origins: [{ x: 200, y: 700 }], ceiling: 600 });

      // Act
      const paths = film(run, 400).map((poses) => falling(poses, run.flying).map((pose) => pose.y));

      // Assert
      const steps = paths.map((ys) => ys.slice(1).map((y, i) => y - ys[i]!));
      const bounces = steps.map((dys) => dys.slice(1).filter((dy, i) => dys[i]! > 0 && dy < 0).length);
      const fastest = FRAME * Math.sqrt(2 * GRAVITY * (FLOOR - 600)) + GRAVITY * FRAME * FRAME;

      expect(bounces).toEqual(paths.map(() => 1));
      expect(steps.flat().every((dy) => Math.abs(dy) <= fastest)).toBe(true);
    });

    it("跳ねたら、横の速さは 0.4 倍になる（噴き出したときと、寝る前のコマで比べる）", () => {
      // Arrange
      const run = shower({ tier: "jackpot", origins: [{ x: 200, y: 700 }], ceiling: 600 });

      // Act
      const paths = film(run, 400).map((poses) => falling(poses, run.flying));

      // Assert
      const ratios = paths.flatMap((poses) => {
        const xs = poses.map((pose) => pose.x);
        const inside = xs.every((x) => x > 8 && x < WIDTH - 8);
        const first = xs[1]! - xs[0]!;
        const last = xs.at(-1)! - xs.at(-2)!;
        return inside && Math.abs(first) > 0.5 ? [last / first] : [];
      });

      expect(ratios.length).toBeGreaterThan(20);
      expect(ratios.every((ratio) => Math.abs(ratio - 0.4) < 1e-6)).toBe(true);
    });

    it.for([
      // 噴き出す場所（±20px）が端から 8px より内に収まるカード
      ["端から 8px より内で噴き出すカード", 40],
      // 噴き出す場所が端から 8px より外にはみ出すカード
      ["端の近くのカード", 10],
    ] as const)("%s: 画面の端から 8px に着いたら跳ね返り、次のコマでは内へ動いている", ([, inset]) => {
      // Arrange
      const run = shower({
        tier: "jackpot",
        origins: [
          { x: inset, y: 600 },
          { x: WIDTH - inset, y: 600 },
        ],
        ceiling: 100,
      });

      // Act
      const paths = film(run, 400).map((poses) => falling(poses, run.flying).map((pose) => pose.x));

      // Assert
      const touches = paths.flatMap((xs) =>
        xs.slice(0, -1).flatMap((x, i) => (x === 8 || x === WIDTH - 8 ? [[x, xs[i + 1]!]] : [])),
      );

      expect(touches.length).toBeGreaterThan(20);
      expect(touches.every(([edge, next]) => (edge === 8 ? next! > 8 : next! < WIDTH - 8))).toBe(true);
    });

    it("端から 8px より外で噴き出したコインは、端より内に置き、次のコマからは同じ速さで内へ動く（内へ流れていたものも、外へ流れていたものも）", () => {
      // Arrange
      const run = shower({
        tier: "jackpot",
        origins: [
          { x: 10, y: 600 },
          { x: WIDTH - 10, y: 600 },
        ],
        ceiling: 100,
      });

      // Act
      const paths = film(run, 400).map((poses) => {
        const shown = poses.findIndex((pose) => pose.alpha === 1);
        return { spawn: poses[shown - 1]!.x, xs: poses.slice(shown, shown + 3).map((pose) => pose.x) };
      });

      // Assert
      const outside = paths.filter(({ spawn }) => spawn < 8 || spawn > WIDTH - 8);
      const moves = outside.map(({ spawn, xs: [first, second, third] }) => {
        const inward = spawn < 8 ? 1 : -1;
        return { first: first!, steps: [inward * (second! - first!), inward * (third! - second!)] };
      });

      expect(moves.length).toBeGreaterThan(20);
      expect(moves.filter(({ first }) => first === 8 || first === WIDTH - 8).length).toBeGreaterThan(10);
      expect(moves.every(({ first }) => first >= 8 && first <= WIDTH - 8)).toBe(true);
      expect(moves.every(({ steps: [one, two] }) => one! > 0 && Math.abs(two! - one!) < 1e-9)).toBe(true);
    });

    it.for([
      ["真ん中", 200],
      ["左の端の近く", 30],
      ["右の端の近く", WIDTH - 30],
    ] as const)(
      "%s: 寝かせたコインは、その列に 4px、隣の列に 2px、その隣に 1px の厚みを足し、次のコインはその上に寝る（列は 10px ごと）",
      ([, x]) => {
        // Arrange
        const { heap, flying, until } = shower({ tier: "jackpot", origins: [{ x, y: 700 }], ceiling: 650 });

        // Act
        until(() => flying.particleChildren.length === 0);

        // Assert
        const piled = Array.from({ length: Math.ceil(WIDTH / 10) + 1 }, () => 0);
        const rests = heap.particleChildren.map((coin) => {
          const column = Math.round(coin.x / 10);
          const rest = FLOOR - piled[column]!;
          for (const [offset, depth] of [
            [0, 4],
            [-1, 2],
            [1, 2],
            [-2, 1],
            [2, 1],
          ] as const) {
            if (column + offset >= 0 && column + offset < piled.length) piled[column + offset]! += depth;
          }
          return [coin.y, rest];
        });

        expect(rests.every(([y, rest]) => y === rest)).toBe(true);
      },
    );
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

    it.for(Object.keys(TIERS) as Tier[])(
      "%s: 落ちきらなくても、噴き出し終えて 1.4 秒を過ぎたコマで流れ込ませ始める",
      (tier) => {
        // Arrange
        const { credits, runOut } = shower({ tier, origins: [{ x: 200, y: 830 }], ceiling: 0 });

        // Act
        runOut();

        // Assert
        const flowAt = (Math.floor((BURST[tier] + 1400) / FRAME) + 1) * FRAME;

        expect(credits[0]!.at).toBe(Math.ceil((flowAt + 350 + 420) / FRAME) * FRAME);
      },
    );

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

    it("着いた音は、前の音からちょうど 70ms たったコマでも鳴らす", () => {
      // Arrange
      const { clinks, runOut } = shower({ tier: "jackpot", frame: 10 });

      // Act
      runOut();

      // Assert
      const gaps = clinks.slice(1).map((at, i) => at - clinks[i]!);

      expect(Math.min(...gaps)).toBe(70);
    });

    it("飛んでいるコインは、残高へ近づくばかりで、だんだん小さくなる（26px の 60% まで）", () => {
      // Arrange
      const run = shower({ tier: "large", origins: [{ x: 200, y: 700 }], ceiling: 600 });

      // Act
      const paths = film(run).map((poses) => {
        const start = poses.findIndex((pose) => pose.layer === run.heap && pose.rotation === 0);
        return { size: poses[start - 1]!.scaleX, flight: poses.slice(start).filter((pose) => pose.alpha === 1) };
      });

      // Assert
      const away = (pose: Pose) => Math.hypot(pose.x - run.hand.x, pose.y - run.hand.y);

      expect(paths.every(({ flight }) => flight.length > 0)).toBe(true);
      expect(
        paths.every(({ size, flight }) =>
          flight.every(
            (pose, i) =>
              pose.scaleX <= size + 1e-9 &&
              pose.scaleX >= size * 0.6 - 1e-9 &&
              (i === 0 || (away(pose) <= away(flight[i - 1]!) + 1e-9 && pose.scaleX <= flight[i - 1]!.scaleX + 1e-9)),
          ),
        ),
      ).toBe(true);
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

    it("早送りしたら、i 枚目を 0.2 秒を枚数で割った i 倍の時刻のコマ（ちょうども含む）から飛ばす", () => {
      // Arrange
      const { scene, heap, flying, step, until, elapsed } = shower({
        tier: "medium",
        origins: [{ x: 200, y: 700 }],
        ceiling: 600,
      });
      until(() => flying.particleChildren.length === 0);
      const at = elapsed();
      const departs = Array.from({ length: TIERS.medium }, (_, i) => at + (i / TIERS.medium) * 200);

      // Act
      scene.finish();
      const seen = Array.from({ length: 200 / FRAME + 1 }, () => {
        step();
        const started = heap.particleChildren.filter((coin) => coin.rotation === 0 || coin.alpha === 0).length;
        return [started, departs.filter((time) => time <= elapsed()).length];
      });

      // Assert
      expect(seen.every(([started, due]) => started === due)).toBe(true);
    });

    it("流れ込んでいる途中で早送りしても、飛んでいるコインと 0.2 秒のうちに飛ぶコインはそのままにし、残りを 0.2 秒に散らして飛ばす", () => {
      // Arrange
      const run = shower({ tier: "large", origins: [{ x: 200, y: 700 }], ceiling: 600 });
      run.until(() => run.credits.length >= 10);
      const at = run.elapsed();

      // Act
      run.scene.finish();
      const paths = film(run);

      // Assert
      const away = (pose: Pose) => Math.hypot(pose.x - run.hand.x, pose.y - run.hand.y);
      const flights = paths.map((poses) => poses.filter((pose) => pose.rotation === 0 && pose.alpha === 1));

      expect(
        flights.every((flight) => flight.every((pose, i) => i === 0 || away(pose) <= away(flight[i - 1]!) + 1e-9)),
      ).toBe(true);
      expect(run.credits).toHaveLength(TIERS.large);
      expect(run.elapsed()).toBeLessThanOrEqual(at + 200 + 420 + FRAME);
    });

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

    it.for([
      ["jackpot", 3],
      ["large", 40],
    ] as const)(
      "%s: %i 枚着いたあとに重くなったら、残りの半分まで、まだ飛んでいないコインだけを捨てる",
      ([tier, count]) => {
        // Arrange
        const { stage, heap, coins, step, until, credits } = shower({
          tier,
          origins: [{ x: 200, y: 700 }],
          ceiling: 600,
        });
        until(() => credits.length >= count);
        const shown = heap.particleChildren.filter((coin) => coin.alpha === 1);
        const flying = shown.filter((coin) => coin.rotation === 0);
        const waiting = shown.length - flying.length;

        // Act
        step(true);

        // Assert
        const dropped = Math.min(Math.floor(shown.length / 2), waiting);

        expect(stage.parts!.kept()).toBe(TIERS[tier] - dropped);
        expect(flying.every((coin) => coins().includes(coin))).toBe(true);
      },
    );

    it("一度減らしたあと、まだ飛んでいないコインがあっても、残りがちょうど 20 枚なら減らさない", () => {
      // Arrange
      const { stage, heap, step, until, credits } = shower({
        tier: "medium",
        origins: [{ x: 200, y: 700 }],
        ceiling: 600,
      });
      step(true);
      until(() => credits.length >= 10);
      const arrived = credits.length;
      const waiting = heap.particleChildren.filter((coin) => coin.alpha === 1 && coin.rotation !== 0).length;

      // Act
      step(true);

      // Assert
      expect([arrived, stage.parts!.kept() - arrived]).toEqual([10, 20]);
      expect(waiting).toBeGreaterThan(0);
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
