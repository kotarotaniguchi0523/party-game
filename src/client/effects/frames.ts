/**
 * 演出の1コマの進め方（stage.ts が requestAnimationFrame につなぐ）。PixiJS の Ticker を使わずここで回し、
 * 描くときの例外と context lost を1か所で受けて、演出を終わらせる（止まった canvas を残さない）。
 * 画面を隠すと requestAnimationFrame は止まり、戻ったあとの1コマも長さを `MAX_STEP_MS` で抑える。
 */

/** 1コマで進める時間の上限。止まっていたあとに、まとめて進めて飛ばない。 */
const MAX_STEP_MS = 50;
/** 直近のこのコマ数の平均がこれより遅ければ、重い端末とみなす。 */
const SLOW_FRAMES = 20;
const SLOW_FRAME_MS = 24;

/** コマを頼む（requestAnimationFrame と cancelAnimationFrame）。 */
export type FrameClock = {
  request: (tick: (now: number) => void) => number;
  cancel: (id: number) => void;
};

/** 回しているコマ。`stop` は止めて終わりを知らせ（1回だけ）、`halt` は知らせずに止める（片付け）。 */
export type FrameLoop = { stop: () => void; halt: () => void };

/**
 * `start` の時刻から、毎コマ `step(ms, slow)` を呼んで `render` で描く。`step` が false を返すか、描くときに投げたら
 * 止めて `done` を呼ぶ。`ms` は前のコマからの時間（`MAX_STEP_MS` まで）。`slow` は直近の 20 コマの平均が遅いとき
 * true（呼ぶ側で粒を減らす）で、true にしたら数え直す。
 */
export function runFrames(
  { step, render, done }: { step: (ms: number, slow: boolean) => boolean; render: () => void; done: () => void },
  start: number,
  clock: FrameClock,
): FrameLoop {
  let last = start;
  let stopped = false;
  let frame = 0;
  const times: number[] = [];
  const halt = () => {
    stopped = true;
    clock.cancel(frame);
  };
  const stop = () => {
    if (stopped) return;
    halt();
    done();
  };
  const tick = (now: number) => {
    const ms = Math.min(MAX_STEP_MS, Math.max(0, now - last));
    last = now;
    times.push(ms);
    if (times.length > SLOW_FRAMES) times.shift();
    const slow = times.length === SLOW_FRAMES && times.reduce((a, b) => a + b) / SLOW_FRAMES > SLOW_FRAME_MS;
    if (slow) times.length = 0;
    try {
      if (!step(ms, slow)) {
        stop();
        return;
      }
      render();
    } catch {
      stop();
      return;
    }
    frame = clock.request(tick);
  };
  frame = clock.request(tick);
  return { stop, halt };
}
