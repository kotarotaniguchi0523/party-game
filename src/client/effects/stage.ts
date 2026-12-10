/**
 * 演出の canvas（PixiJS）。hit.ts と winner.ts が使い、どちらも `import()` で遅れて読み込む（最初の JS に入れない）。
 * 1コマの進め方は frames.ts（ここで requestAnimationFrame につなぐ）。
 */
import { Application, Assets, ParticleContainer } from "pixi.js";
import type { Container, Particle, Texture } from "pixi.js";
import { runFrames } from "./frames";
import type { FrameLoop } from "./frames";
import type { Scene } from "./runner";

/** 演出の canvas。`particles` で粒の層を足し、`scene` で runner.ts が流せる演出にする。 */
export type EffectStage = {
  /** 画面の大きさ（CSS の px）。 */
  screen: { width: number; height: number };
  /** 図形を足す根（粒の層より奥）。 */
  root: Container;
  /** `urls` の順の絵。 */
  textures: Texture[];
  particles: (layerTexture: Texture) => ParticleContainer<Particle>;
  scene: (parts: SceneParts) => Scene;
};
/** 演出の中身。`step` は毎コマ呼び、`finish` は早送り。`particles` と `kept()` は計測の記録に添える粒の数。 */
export type SceneParts = {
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
    // oxlint-disable-next-line unicorn/prefer-global-this -- PixiJS の resizeTo は Window を受け、globalThis の型は Window にならない
    resizeTo: window,
    backgroundAlpha: 0,
    antialias: false,
    autoDensity: true,
    resolution: Math.min(devicePixelRatio, 2),
    autoStart: false,
  });
  host.appendChild(app.canvas);

  let loop: FrameLoop | undefined;
  let destroyed = false;
  let lost = false;
  const onLost = () => {
    lost = true;
    loop?.stop();
  };
  app.canvas.addEventListener("webglcontextlost", onLost);

  /**
   * 毎コマ `step(ms, slow)` を呼んで描く。`step` が false を返すか、描けなくなったら止めて `done` を呼ぶ。
   * 描けなくなった（context lost）ときは、そのわけを添える（runner.ts が知らせる）。
   */
  const run = (step: SceneParts["step"], done: (failure?: Error) => void) => {
    if (destroyed) return;
    const finished = () => done(lost ? new Error("WebGL context lost") : undefined);
    loop = runFrames({ step, render: () => app.render(), done: finished }, performance.now(), {
      request: (tick) => requestAnimationFrame(tick),
      cancel: (id) => cancelAnimationFrame(id),
    });
  };
  const destroy = () => {
    destroyed = true;
    loop?.halt();
    app.canvas.removeEventListener("webglcontextlost", onLost);
    app.destroy({ removeView: true }, { children: true });
  };

  return {
    screen: app.screen,
    root: app.stage,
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
