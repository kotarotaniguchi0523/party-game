/**
 * 演出の canvas（PixiJS）。hit.ts と winner.ts が使い、どちらも `import()` で遅れて読み込む（最初の JS に入れない）。
 *
 * 1コマの進め方は PixiJS の Ticker を使わず、ここで requestAnimationFrame を回す。描くときの例外と
 * context lost を1か所で受けて、演出を終わらせる（止まった canvas を残さない）ため。
 * 画面を隠すと requestAnimationFrame は止まり、戻ったあとの1コマも長さを `MAX_STEP_MS` で抑える。
 */
import { Application, Assets, ParticleContainer } from "pixi.js";
import type { Particle, Texture } from "pixi.js";
import type { Scene } from "./runner";

/** 1コマで進める時間の上限。止まっていたあとに、まとめて進めて飛ばない。 */
const MAX_STEP_MS = 50;
/** 直近のこのコマ数の平均がこれより遅ければ、重い端末とみなす。 */
const SLOW_FRAMES = 20;
const SLOW_FRAME_MS = 24;

/** 演出の canvas。`particles` で粒の層を足し、`scene` で runner.ts が流せる演出にする。 */
type EffectStage = {
  app: Application;
  /** `urls` の順の絵。 */
  textures: Texture[];
  particles: (layerTexture: Texture) => ParticleContainer<Particle>;
  scene: (parts: SceneParts) => Scene;
};
/** 演出の中身。`step` は毎コマ呼び、`finish` は早送り。`particles` と `kept()` は計測の記録に添える粒の数。 */
type SceneParts = {
  particles: number;
  step: (ms: number, slow: boolean) => boolean;
  finish: () => void;
  kept: () => number;
};

/**
 * `urls` の絵を読み込んでから、画面いっぱいの透明な canvas を `host` に置く。絵を読めない、描けない端末では例外になる
 * （呼ぶ側は演出なしで続ける）。絵を先に読むので、読めなかったときに canvas と WebGL の context が残らない。
 */
export async function openStage(host: HTMLElement, urls: readonly string[]): Promise<EffectStage> {
  // 絵は Assets が持ち続け、次の演出でも使い回す
  const textures = await Promise.all(urls.map(async (url) => Assets.load<Texture>(url)));
  const app = new Application();
  await app.init({
    // PixiJS は Window を受ける（globalThis の型は Window にならない）
    // oxlint-disable-next-line unicorn/prefer-global-this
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

  /**
   * 毎コマ `step(ms)` を呼んで描く。`step` が false を返すか、描けなくなったら止めて `done` を呼ぶ。
   * `slow` は直近の 20 コマの平均が遅いとき true（呼ぶ側で粒を減らす）。
   */
  const run = (step: (ms: number, slow: boolean) => boolean, done: () => void) => {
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
        if (!step(ms, slow)) {
          stop();
          return;
        }
        app.render();
      } catch {
        stop();
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  };
  const destroy = () => {
    stopped = true;
    cancelAnimationFrame(frame);
    app.canvas.removeEventListener("webglcontextlost", onLost);
    app.destroy({ removeView: true }, { children: true });
  };

  return {
    app,
    /** `urls` の順の絵。 */
    textures,
    /** 粒の層を足す（あとから足した層ほど手前）。1つの層の粒は、どれも `layerTexture` の絵を使う。 */
    particles: (layerTexture: Texture) =>
      app.stage.addChild(
        new ParticleContainer<Particle>({
          texture: layerTexture,
          dynamicProperties: { position: true, rotation: true, vertex: true, color: true },
        }),
      ),
    /**
     * runner.ts で流せる演出にする。`step` は毎コマ呼び、`finish` は早送り。
     * 計測の記録には、最初の粒の数 `particles` と、片付けるときに残っていた粒の数 `kept()` を添える。
     */
    scene({ particles, step, finish, kept }) {
      const info = { particles, kept: particles, renderer: app.renderer.name };
      return {
        info,
        play: (done) => run(step, done),
        finish,
        destroy: () => {
          info.kept = kept();
          destroy();
        },
      };
    },
  };
}
