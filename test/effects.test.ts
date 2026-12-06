import { describe, expect, it, vi } from "vite-plus/test";
import { runEffect, type Scene } from "../src/client/effects/runner";
import { openStage } from "../src/client/effects/stage";
import { stageChange } from "../src/client/transition";

// PixiJS の代わり。絵の読み込みと、canvas（Application）を作ったかだけを見る
const pixi = vi.hoisted(() => ({ load: vi.fn(), created: vi.fn() }));
vi.mock("pixi.js", () => ({
  Assets: { load: pixi.load },
  Application: class {
    constructor() {
      pixi.created();
    }
  },
  ParticleContainer: class {},
}));

/** 演出の代わり。`play` で受け取った `done` を持っておき、テストから終わらせる。 */
function fakeScene() {
  const scene = {
    done: undefined as (() => void) | undefined,
    info: { particles: 10, kept: 10, renderer: "webgl" },
    play: vi.fn((done: () => void) => {
      scene.done = done;
    }),
    finish: vi.fn(),
    destroy: vi.fn(),
  };
  return scene satisfies Scene;
}

const flush = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

function setup() {
  const scene = fakeScene();
  // 読み込みを外から済ませる（または失敗させる）
  const load = Promise.withResolvers<Scene>();
  const settle = vi.fn<() => void>();
  const effect = runEffect("test", () => load.promise, settle);
  return { scene, load, settle, effect };
}

describe("演出の進み方（effects/runner.ts）", () => {
  it("読み込んで再生し、演出が終わったら片付けて終わりの形にする", async () => {
    const { scene, load, settle, effect } = setup();
    expect(effect.state).toBe("loading");
    load.resolve(scene);
    await flush();
    expect(effect.state).toBe("playing");
    expect(scene.play).toHaveBeenCalledOnce();
    scene.done!();
    expect(effect.state).toBe("done");
    expect(scene.destroy).toHaveBeenCalledOnce();
    expect(settle).toHaveBeenCalledOnce();
    // 計測の記録を出す
    expect(performance.getEntriesByName("effect:test").at(-1)).toMatchObject({ detail: scene.info });
  });

  it("読み込みの途中で早送りされたら、用意が済んでも再生せず、すぐに終わりの形にする", async () => {
    const { scene, load, settle, effect } = setup();
    effect.skip();
    expect(effect.state).toBe("done");
    expect(settle).toHaveBeenCalledOnce();
    load.resolve(scene);
    await flush();
    expect(scene.play).not.toHaveBeenCalled();
    expect(scene.destroy).toHaveBeenCalledOnce();
    expect(settle).toHaveBeenCalledOnce();
  });

  it("読み込みの途中で画面を離れたら、あとで届いた演出を捨て、遅れて何も呼ばない", async () => {
    const { scene, load, settle, effect } = setup();
    effect.destroy();
    load.resolve(scene);
    await flush();
    expect(scene.play).not.toHaveBeenCalled();
    expect(scene.destroy).toHaveBeenCalledOnce();
    expect(settle).toHaveBeenCalledOnce();
    effect.skip();
    effect.destroy();
    expect(settle).toHaveBeenCalledOnce();
  });

  it("再生中の早送りは仕上げに移り、もう一度の早送りですぐに終える", async () => {
    const { scene, load, settle, effect } = setup();
    load.resolve(scene);
    await flush();
    effect.skip();
    expect(effect.state).toBe("finishing");
    expect(scene.finish).toHaveBeenCalledOnce();
    expect(settle).not.toHaveBeenCalled();
    effect.skip();
    expect(effect.state).toBe("done");
    expect(scene.destroy).toHaveBeenCalledOnce();
    expect(settle).toHaveBeenCalledOnce();
    // 片付けたあとに演出が done を呼んでも、何もしない
    scene.done!();
    expect(settle).toHaveBeenCalledOnce();
  });

  it("仕上げのあと演出が終わったら、片付けて終わりの形にする", async () => {
    const { scene, load, settle, effect } = setup();
    load.resolve(scene);
    await flush();
    effect.skip();
    scene.done!();
    expect(effect.state).toBe("done");
    expect(settle).toHaveBeenCalledOnce();
  });

  it("どの状態でも片付けは1回だけで、終わりの形も1回だけ見せる", async () => {
    const { scene, load, settle, effect } = setup();
    load.resolve(scene);
    await flush();
    effect.destroy();
    effect.destroy();
    expect(effect.state).toBe("done");
    expect(scene.destroy).toHaveBeenCalledOnce();
    expect(settle).toHaveBeenCalledOnce();
  });

  it("読み込めない（WebGL がないなど）ときは、演出なしで終わりの形にする", async () => {
    const { load, settle, effect } = setup();
    load.reject(new Error("no webgl"));
    await flush();
    expect(effect.state).toBe("done");
    expect(settle).toHaveBeenCalledOnce();
  });

  it("再生を始められない、仕上げで投げた、描けなくなった、のどれでも終わりの形にする", async () => {
    const throwing = setup();
    throwing.scene.play.mockImplementation(() => {
      throw new Error("render failed");
    });
    throwing.load.resolve(throwing.scene);
    await flush();
    expect(throwing.effect.state).toBe("done");
    expect(throwing.scene.destroy).toHaveBeenCalledOnce();
    expect(throwing.settle).toHaveBeenCalledOnce();

    const finishing = setup();
    finishing.scene.finish.mockImplementation(() => {
      throw new Error("lost");
    });
    finishing.load.resolve(finishing.scene);
    await flush();
    finishing.effect.skip();
    expect(finishing.effect.state).toBe("done");
    expect(finishing.settle).toHaveBeenCalledOnce();

    // context lost は、演出が done を呼んで知らせる
    const lost = setup();
    lost.load.resolve(lost.scene);
    await flush();
    lost.scene.done!();
    expect(lost.effect.state).toBe("done");
    expect(lost.settle).toHaveBeenCalledOnce();
  });
});

describe("演出の canvas（effects/stage.ts）", () => {
  it("絵を読み込めなければ、canvas を作らずに失敗する（WebGL の context を残さない）", async () => {
    pixi.load.mockImplementation((url: string) =>
      url === "coin-tilt.webp" ? Promise.reject(new Error("404")) : Promise.resolve({}),
    );
    await expect(openStage({} as HTMLElement, ["coin.webp", "coin-tilt.webp"])).rejects.toThrow("404");
    expect(pixi.load).toHaveBeenCalledTimes(2);
    expect(pixi.created).not.toHaveBeenCalled();
  });
});

describe("局面の移り変わりの種類（transition.ts）", () => {
  it("局面が変わらない、最初の局面は切り替えにしない", () => {
    expect(stageChange(undefined, "lobby")).toBeNull();
    expect(stageChange("betting", "betting")).toBeNull();
  });

  it("進む、戻る、開示、最終結果を分ける", () => {
    expect(stageChange("lobby", "waiting")).toBe("stage-forward");
    expect(stageChange("titleShown", "betting")).toBe("stage-forward");
    expect(stageChange("betting", "locked")).toBe("stage-forward");
    expect(stageChange("locked", "revealed")).toBe("reveal");
    // 結果から次の曲へは進む
    expect(stageChange("revealed", "titleShown")).toBe("stage-forward");
    expect(stageChange("revealed", "finished")).toBe("final");
    expect(stageChange("waiting", "finished")).toBe("final");
    // 取り消し、中断、もう一度遊ぶは戻る
    expect(stageChange("titleShown", "waiting")).toBe("stage-back");
    expect(stageChange("revealed", "locked")).toBe("stage-back");
    expect(stageChange("betting", "waiting")).toBe("stage-back");
    expect(stageChange("finished", "lobby")).toBe("stage-back");
  });

  it("デモに入るのは進む、デモの開示は開示、やり直しと出るのは戻る", () => {
    expect(stageChange("lobby", "practicing")).toBe("stage-forward");
    expect(stageChange("practicing", "practiceRevealed")).toBe("reveal");
    expect(stageChange("practiceRevealed", "practicing")).toBe("stage-back");
    expect(stageChange("practicing", "lobby")).toBe("stage-back");
    expect(stageChange("practiceRevealed", "revealed")).toBe("stage-back");
  });
});
