/**
 * PixiJS の演出（結果発表のコイン、最終結果）の進み方。演出の中身は知らず、読み込み → 再生 → 仕上げ → 終わり の順だけを守る。
 *
 * - loading: 演出のモジュール、絵、canvas を用意している。早送りされたら、用意が済んでも再生せずに終わる。
 * - playing: 再生中。早送りで finishing に移り、演出に短い仕上げをさせる。
 * - finishing: 仕上げ中。もう一度の早送りで、すぐに終わる。
 * - done: 片付けて、終わりの形（上の帯の残高など）を `settle` で必ず1回だけ見せた。このあとは何も呼ばない。
 *
 * 片付け（destroy）は、どの状態からでもすぐに done にする。読み込みの途中なら、届いた演出をその場で捨てる。
 * 読み込めない、再生の途中で描けなくなった（WebGL がない、context lost）ときも、演出なしで done にし、そのことをサーバーへ知らせる
 * （演出の名前と、読み込み、再生、仕上げのどこで失敗したか。再生の途中で context が失われたときは `context`）。
 */
import { onTap } from "../dom";
import type { Problem } from "../report";
import { reportProblem } from "../reporter";

/** 用意が済んで、動かせる演出。 */
export type Scene = {
  /** 動かし始める。終わったときに `done` を呼ぶ。描けなくなったとき（context lost）は、そのわけを添えて呼ぶ。 */
  play: (done: (failure?: Error) => void) => void;
  /** 早送り。短い仕上げのあと `done` を呼ぶ。 */
  finish: () => void;
  /** canvas、絵、リスナーをすべて片付ける。 */
  destroy: () => void;
  /** 計測（?perf=1）の記録に添える値。粒の数（最初と、重い端末で減らしたあと）と描き方（webgl など）。 */
  readonly info: { particles: number; kept: number; renderer: string };
};

type EffectState = "loading" | "playing" | "finishing" | "done";

/** 流している演出。state で進み具合を読み、skip で早送り、destroy で片付ける。 */
export type Effect = { readonly state: EffectState; skip: () => void; destroy: () => void };

/**
 * `load` で演出を用意して流す。`name` は計測の記録の名前（performance.measure の `effect:<name>`）。
 * 返す `skip` は画面のタップ、`destroy` は画面を離れたときと、端末が画面を隠したときに呼ぶ。失敗は `report` で知らせる。
 */
export function runEffect(
  name: string,
  load: () => Promise<Scene>,
  settle: () => void,
  report: (problem: Problem) => void = reportProblem,
): Effect {
  let state: EffectState = "loading";
  let scene: Scene | undefined;
  let started = 0;
  const end = () => {
    if (state === "done") return;
    const playing = scene;
    state = "done";
    scene = undefined;
    playing?.destroy();
    if (playing) performance.measure(`effect:${name}`, { start: started, detail: playing.info });
    settle();
  };
  const fail = (stage: "load" | "play" | "finish" | "context", error: unknown) => {
    report({ kind: "effect", error, detail: { effect: name, stage } });
    end();
  };
  const begin = (loaded: Scene) => {
    // 用意しているあいだに早送りか片付けがあった
    if (state !== "loading") {
      loaded.destroy();
      return;
    }
    scene = loaded;
    state = "playing";
    started = performance.now();
    try {
      // 再生の終わりに渡るわけは、描けなくなった（WebGL の context lost）ことだけ（stage.ts）
      loaded.play((failure) => {
        if (failure) fail("context", failure);
        else end();
      });
    } catch (error) {
      fail("play", error);
    }
  };
  // 読み込みの失敗だけを "load" として知らせる（再生で投げたものは begin の中で "play" として受ける）
  void (async () => {
    let loaded: Scene;
    try {
      loaded = await load();
    } catch (error) {
      fail("load", error);
      return;
    }
    begin(loaded);
  })();
  return {
    get state() {
      return state;
    },
    skip() {
      if (state !== "playing") {
        end();
        return;
      }
      state = "finishing";
      try {
        scene!.finish();
      } catch (error) {
        fail("finish", error);
      }
    },
    destroy: end,
  };
}

/**
 * 画面に演出をつなぐ。どこかをタップしたら早送りし（`onSkip` も呼ぶ。スクロールでは早送りしない）、端末が画面を隠したら終わりの形にして片付ける
 * （戻ったときに、止まっていた分をまとめて動かさない）。返す関数は画面を離れたときに呼ぶ。
 */
export function bindEffect(effect: Effect, onSkip?: () => void): () => void {
  const skip = () => {
    effect.skip();
    onSkip?.();
  };
  const hide = () => {
    if (document.visibilityState === "hidden") effect.destroy();
  };
  const untap = onTap(skip);
  document.addEventListener("visibilitychange", hide);
  return () => {
    untap();
    document.removeEventListener("visibilitychange", hide);
    effect.destroy();
  };
}
