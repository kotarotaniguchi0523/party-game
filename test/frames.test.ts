/**
 * 演出の1コマの進め方（src/client/effects/frames.ts）。requestAnimationFrame の代わりに FakeFrames を渡し、
 * コマの時刻を決めて描かせ、`step` に渡る長さと重さの印、描いた回数、終わりの知らせを確かめる。
 */
import { describe, expect, it } from "vite-plus/test";
import { runFrames } from "../src/client/effects/frames";
import { FakeFrames } from "./fakes";

/** `start` から回し始める。`step` に渡ったものと、描いた回数と、終わりの知らせの回数を残す。 */
function loop({ start = 1000, keepGoing = (_frame: number): boolean => true, fails = "" } = {}) {
  const frames = new FakeFrames();
  const steps: { ms: number; slow: boolean }[] = [];
  const seen = { renders: 0, dones: 0 };
  const control = runFrames(
    {
      step: (ms, slow) => {
        steps.push({ ms, slow });
        if (fails === "step") throw new Error("描けない");
        return keepGoing(steps.length);
      },
      render: () => {
        seen.renders += 1;
        if (fails === "render") throw new Error("context lost");
      },
      done: () => {
        seen.dones += 1;
      },
    },
    start,
    frames,
  );
  /** `ms` ずつ間を空けて、`count` コマ描く。 */
  const drawEvery = (ms: number, count: number, from = start) => {
    for (let i = 1; i <= count; i += 1) frames.draw(from + ms * i);
  };
  return { frames, steps, seen, control, drawEvery };
}

describe("演出の1コマの進め方（runFrames）", () => {
  it("前のコマからの時間を渡し、描いて、次のコマを頼む", () => {
    // Arrange
    const { frames, steps, seen } = loop({ start: 1000 });

    // Act
    frames.draw(1016);
    frames.draw(1040);

    // Assert
    expect(steps.map((each) => each.ms)).toEqual([16, 24]);
    expect(seen.renders).toBe(2);
    expect(frames.waiting).toBe(true);
    expect(seen.dones).toBe(0);
  });

  it.for([
    [1200, 50],
    [1050, 50],
    [1049, 49],
    [900, 0],
  ] as const)(
    "時刻 %i のコマでは %i ms 進める（止まっていたあとも 50ms まで、時計が戻っても負にしない）",
    ([now, ms]) => {
      // Arrange
      const { frames, steps } = loop({ start: 1000 });

      // Act
      frames.draw(now);

      // Assert
      expect(steps).toEqual([{ ms, slow: false }]);
    },
  );

  it("step が false を返したら、描かずに止めて、終わりを1回知らせる", () => {
    // Arrange
    const { frames, seen } = loop({ keepGoing: (frame) => frame < 3 });

    // Act
    for (const now of [1016, 1032, 1048, 1064]) frames.draw(now);

    // Assert
    expect(seen.renders).toBe(2);
    expect(seen.dones).toBe(1);
    expect(frames.waiting).toBe(false);
  });

  it.for(["step", "render"] as const)("%s で投げたら（描けなくなったら）、止めて終わりを知らせる", (fails) => {
    // Arrange
    const { frames, seen } = loop({ fails });

    // Act
    frames.draw(1016);

    // Assert
    expect(seen.dones).toBe(1);
    expect(frames.waiting).toBe(false);
  });

  it("外から止めたら（context lost）、頼んだコマを取り消し、終わりは1回だけ知らせる", () => {
    // Arrange
    const { frames, seen, control } = loop();
    frames.draw(1016);

    // Act
    control.stop();
    control.stop();

    // Assert
    expect(seen.dones).toBe(1);
    expect(frames.waiting).toBe(false);
  });

  it("片付けで止めたら、終わりを知らせず、そのあと止めても知らせない", () => {
    // Arrange
    const { frames, seen, control } = loop();

    // Act
    control.halt();
    control.stop();

    // Assert
    expect(seen.dones).toBe(0);
    expect(frames.waiting).toBe(false);
  });

  describe("重い端末", () => {
    it.for([
      [25, 20, [20]],
      [24, 20, []],
      [25, 19, []],
      [30, 45, [20, 40]],
    ] as const)("%i ms のコマが %i 続いたら、重い印を付けるコマ: %j", ([ms, count, expected]) => {
      // Arrange
      const { steps, drawEvery } = loop();

      // Act
      drawEvery(ms, count);

      // Assert
      const slowFrames = steps.flatMap((each, i) => (each.slow ? [i + 1] : []));

      expect(slowFrames).toEqual(expected);
    });

    it("直近の 20 コマだけで見る（前の速いコマは忘れる）", () => {
      // Arrange
      const { steps, drawEvery } = loop();
      drawEvery(1, 5);

      // Act
      drawEvery(30, 20, 1005);

      // Assert
      const slowFrames = steps.flatMap((each, i) => (each.slow ? [i + 1] : []));

      expect(slowFrames).toEqual([21]);
    });
  });
});
