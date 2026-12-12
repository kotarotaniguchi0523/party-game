/**
 * 計測の表示の数え方（src/client/perf-stats.ts）。コマの時刻を入れて、出てくる数と行を確かめる。
 */
import { describe, expect, it } from "vite-plus/test";
import { createFrameLog, fixed, liveLine, rendererOf, runLine, statsOf } from "../src/client/perf-stats";

const FRAME = 1000 / 60;
/** `count` コマを `ms` ミリ秒ずつ。 */
const frames = (count: number, ms = FRAME) => Array.from({ length: count }, () => ms);

describe("計測の数え方", () => {
  describe("statsOf", () => {
    it("60fps で描けたコマは、平均も 1% low も 60、落ちたコマはない", () => {
      // Arrange
      const intervals = frames(60);

      // Act
      const stats = statsOf(intervals);

      // Assert
      expect(stats.fps).toBeCloseTo(60);
      expect(stats.low).toBeCloseTo(60);
      expect(stats.longest).toBeCloseTo(FRAME);
      expect(stats.dropped).toBe(0);
      expect(stats.frames).toBe(60);
    });

    it("長いコマは、60fps のコマいくつ分を落としたかで数える", () => {
      // Arrange
      const intervals = [...frames(10), 50, 40];

      // Act
      const stats = statsOf(intervals);

      // Assert
      expect(stats.dropped).toBe(2 + 1);
      expect(stats.longest).toBe(50);
    });

    it("1秒以上の間隔は、画面を隠していたあいだとして数えない", () => {
      // Arrange
      const intervals = [...frames(30), 1000, 5000];

      // Act
      const stats = statsOf(intervals);

      // Assert
      expect(stats.frames).toBe(30);
      expect(stats.fps).toBeCloseTo(60);
    });

    it("1% low は、遅いほうから 1% のコマ（200 コマなら3番目に遅いコマ）の fps", () => {
      // Arrange
      const intervals = [...frames(197), 100, 50, 25];

      // Act
      const stats = statsOf(intervals);

      // Assert
      expect(stats.low).toBe(1000 / 25);
    });

    it("コマがなければ、平均も 1% low もいちばん長いコマも数でない", () => {
      // Arrange
      const intervals: number[] = [];

      // Act
      const stats = statsOf(intervals);

      // Assert
      expect([stats.fps, stats.low, stats.longest].map((value) => fixed(value))).toEqual(["-", "-", "-"]);
      expect(stats.dropped).toBe(0);
    });
  });

  describe("fixed", () => {
    it.for([
      [59.94, 1, "59.9"],
      [59.96, 0, "60"],
      [Number.NaN, 1, "-"],
      [Number.POSITIVE_INFINITY, 1, "-"],
    ] as const)("%d を小数 %i 桁で書くと %s", ([value, digits, expected]) => {
      // Act
      const text = fixed(value, digits);

      // Assert
      expect(text).toBe(expected);
    });

    it("桁を渡さなければ小数1桁", () => {
      // Act
      const text = fixed(16.666);

      // Assert
      expect(text).toBe("16.7");
    });
  });

  describe("createFrameLog", () => {
    it("範囲に入るコマ（始まりと終わりの時刻ちょうどを含む）の、前のコマからの間隔を返す", () => {
      // Arrange
      const log = createFrameLog(0);
      for (const now of [10, 30, 60, 100]) log.record(now);

      // Act
      const intervals = log.between(30, 60);

      // Assert
      expect(intervals).toEqual([20, 30]);
    });

    it.for([
      [
        "65 秒を超えたら、60 秒より古いコマを捨てる（60 秒ちょうど前のコマは残す）",
        [1000, 6001, 66_001],
        [5001, 60_000],
      ],
      ["65 秒ちょうどまでは捨てない", [1000, 66_000], [1000, 65_000]],
    ] as const)("%s", ([, times, expected]) => {
      // Arrange
      const log = createFrameLog(0);

      // Act
      for (const now of times) log.record(now);

      // Assert
      expect(log.between(Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY)).toEqual(expected);
    });

    it("古いコマを捨てたあとも、時刻の範囲に入るコマの間隔を返す", () => {
      // Arrange
      const log = createFrameLog(0);
      for (const now of [1000, 6001, 66_001]) log.record(now);

      // Act
      const intervals = log.between(6001, 66_001);

      // Assert
      expect(intervals).toEqual([5001, 60_000]);
    });
  });

  describe("行", () => {
    it("演出1つの行は、名前、平均 fps、1% low、いちばん長いコマ、落ちたコマ、粒、描き方", () => {
      // Arrange
      const detail = { particles: 130, kept: 130, renderer: "webgl" };

      // Act
      const line = runLine("hit", detail, frames(60));

      // Assert
      expect(line).toBe("hit | 60.0 | 60.0 | 16.7 | 0 | 130 | webgl");
    });

    it("重い端末で粒を減らしたら「最初→残り」、描き方がなければ「-」", () => {
      // Arrange
      const detail = { particles: 130, kept: 65 };

      // Act
      const line = runLine("hit", detail, [50]);

      // Assert
      expect(line).toBe("hit | 20.0 | 20.0 | 50.0 | 2 | 130→65 | -");
    });

    it.for([
      { detail: { renderer: "webgl" }, particles: "-" },
      { detail: { particles: 130, renderer: "webgl" }, particles: "130→-" },
    ])("粒の数を知らないところは「-」: $particles", ({ detail, particles }) => {
      // Act
      const line = runLine("flight", detail, [50]);

      // Assert
      expect(line).toBe(`flight | 20.0 | 20.0 | 50.0 | 2 | ${particles} | webgl`);
    });

    it.for([
      ["webgl", "webgpu", "webgpu"],
      ["webgl", "dom", "webgl"],
      ["webgl", undefined, "webgl"],
      ["-", "", "-"],
    ] as const)("描き方は %s のとき、%s の演出が終わったら %s", ([current, renderer, expected]) => {
      // Act
      const next = rendererOf(current, renderer === undefined ? {} : { renderer });

      // Assert
      expect(next).toBe(expected);
    });

    it("直近1秒の行は、fps といちばん長いコマを整数で", () => {
      // Act
      const line = liveLine([...frames(59), 20], 2, "webgl");

      // Assert
      expect(line).toBe("60fps 最長20ms 落ち0 DPR2 webgl");
    });
  });
});
