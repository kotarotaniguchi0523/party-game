/**
 * 演出の canvas（PixiJS）。hit.ts と winner.ts が使い、どちらも `import()` で遅れて読み込む（最初の JS に入れない）。
 *
 * 1コマの進め方は PixiJS の Ticker を使わず、ここで requestAnimationFrame を回す。描くときの例外と
 * context lost を1か所で受けて、演出を終わらせる（止まった canvas を残さない）ため。
 * 画面を隠すと requestAnimationFrame は止まり、戻ったあとの1コマも長さを `MAX_STEP_MS` で抑える。
 */
import { Application, Assets, type Texture } from "pixi.js";

/** 1コマで進める時間の上限。止まっていたあとに、まとめて進めて飛ばない。 */
const MAX_STEP_MS = 50;
/** 直近のこのコマ数の平均がこれより遅ければ、重い端末とみなす。 */
const SLOW_FRAMES = 20;
const SLOW_FRAME_MS = 24;

export type Stage = Awaited<ReturnType<typeof openStage>>;

/** 画面いっぱいの透明な canvas を `host` に置く。描けない端末では例外になる（呼ぶ側は演出なしで続ける）。 */
export async function openStage(host: HTMLElement, url: string) {
  // 絵は Assets が持ち続け、次の演出でも使い回す
  const texture = await Assets.load<Texture>(url);
  const app = new Application();
  await app.init({
    resizeTo: window,
    backgroundAlpha: 0,
    antialias: false,
    autoDensity: true,
    resolution: Math.min(devicePixelRatio, 2),
    autoStart: false,
  });
  host.appendChild(app.canvas);

  let frame = 0;
  let stopped = false;
  let lost: (() => void) | undefined;
  const onLost = () => lost?.();
  app.canvas.addEventListener("webglcontextlost", onLost);
  const times: number[] = [];

  return {
    app,
    texture,
    renderer: app.renderer.name,
    /**
     * 毎コマ `step(ms)` を呼んで描く。`step` が false を返すか、描けなくなったら止めて `done` を呼ぶ。
     * `slow` は直近の 20 コマの平均が遅いとき true（呼ぶ側で粒を減らす）。
     */
    run(step: (ms: number, slow: boolean) => boolean, done: () => void) {
      let last = performance.now();
      const stop = () => {
        if (stopped) return;
        stopped = true;
        cancelAnimationFrame(frame);
        done();
      };
      lost = stop;
      const tick = (now: number) => {
        const ms = Math.min(MAX_STEP_MS, Math.max(0, now - last));
        last = now;
        times.push(ms);
        if (times.length > SLOW_FRAMES) times.shift();
        const slow = times.length === SLOW_FRAMES && times.reduce((a, b) => a + b) / SLOW_FRAMES > SLOW_FRAME_MS;
        if (slow) times.length = 0;
        try {
          if (!step(ms, slow)) return stop();
          app.render();
        } catch {
          return stop();
        }
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    },
    destroy() {
      stopped = true;
      cancelAnimationFrame(frame);
      app.canvas.removeEventListener("webglcontextlost", onLost);
      app.destroy({ removeView: true }, { children: true });
    },
  };
}
