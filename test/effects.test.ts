import { describe, expect, it } from "vite-plus/test";
import { onTap } from "../src/client/dom";
import { bindEffect, runEffect } from "../src/client/effects/runner";
import type { Scene } from "../src/client/effects/runner";
import type { Problem } from "../src/client/report";
import { stageChange } from "../src/client/transition";
import { FakePage, FakeScene, PRIMARY, withPage } from "./fakes";

/** 読み込みが済む（または失敗する）までの非同期を流し切る。 */
const flush = async () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

/**
 * 演出を流し始める。読み込み（絵と canvas の用意）は外から済ませる（`load.resolve`）か失敗させる（`load.reject`）。
 * 終わりの形を見せた回数は `settled.count` に、サーバーへ知らせた失敗は `problems` に残る。
 */
function start(scene = new FakeScene()) {
  const load = Promise.withResolvers<Scene>();
  const settled = { count: 0 };
  const problems: Problem[] = [];
  const effect = runEffect(
    "test",
    async () => load.promise,
    () => {
      settled.count += 1;
    },
    (problem) => {
      problems.push(problem);
    },
  );
  return { scene, load, settled, problems, effect };
}

/** 読み込みが済んで再生している演出。 */
async function playing(scene = new FakeScene()) {
  const run = start(scene);
  run.load.resolve(run.scene);
  await flush();
  return run;
}

describe("演出の進み方（effects/runner.ts）: 読み込み", () => {
  it("読み込んでいるあいだは、何も描かず、終わりの形も見せない", () => {
    // Act
    const { scene, settled, effect } = start();

    // Assert
    expect(effect.state).toBe("loading");
    expect(scene.commands).toEqual([]);
    expect(settled.count).toBe(0);
  });

  it("用意が済んだら再生する", async () => {
    // Arrange
    const { scene, load, settled, effect } = start();

    // Act
    load.resolve(scene);
    await flush();

    // Assert
    expect(effect.state).toBe("playing");
    expect(scene.commands).toEqual(["play"]);
    expect(settled.count).toBe(0);
  });

  it("読み込めない（WebGL がないなど）ときは、演出なしで終わりの形にする", async () => {
    // Arrange
    const { load, settled, effect } = start();

    // Act
    load.reject(new Error("no webgl"));
    await flush();

    // Assert
    expect(effect.state).toBe("done");
    expect(settled.count).toBe(1);
  });

  it.for(["skip", "destroy"] as const)("読み込みの途中の %s は、すぐに終わりの形にする", (operation) => {
    // Arrange
    const { scene, settled, effect } = start();

    // Act
    effect[operation]();

    // Assert
    expect(effect.state).toBe("done");
    expect(scene.commands).toEqual([]);
    expect(settled.count).toBe(1);
  });

  it.for(["skip", "destroy"] as const)(
    "読み込みの途中で %s したら、あとで届いた演出は再生せずに捨てる",
    async (operation) => {
      // Arrange
      const { scene, load, settled, effect } = start();
      effect[operation]();

      // Act
      load.resolve(scene);
      await flush();

      // Assert
      expect(effect.state).toBe("done");
      expect(scene.commands).toEqual(["destroy"]);
      expect(settled.count).toBe(1);
    },
  );
});

describe("演出の進み方（effects/runner.ts）: 再生", () => {
  it("演出が終わったら片付けて終わりの形にし、計測の記録を残す", async () => {
    // Arrange
    const { scene, settled, effect } = await playing();

    // Act
    scene.end();

    // Assert
    expect(effect.state).toBe("done");
    expect(scene.commands).toEqual(["play", "destroy"]);
    expect(settled.count).toBe(1);
    expect(performance.getEntriesByName("effect:test").at(-1)).toMatchObject({ detail: scene.info });
  });

  it("再生中の早送りは仕上げに移り、終わりの形はまだ見せない", async () => {
    // Arrange
    const { scene, settled, effect } = await playing();

    // Act
    effect.skip();

    // Assert
    expect(effect.state).toBe("finishing");
    expect(scene.commands).toEqual(["play", "finish"]);
    expect(settled.count).toBe(0);
  });

  it("仕上げのあと演出が終わったら、片付けて終わりの形にする", async () => {
    // Arrange
    const { scene, settled, effect } = await playing();
    effect.skip();

    // Act
    scene.end();

    // Assert
    expect(effect.state).toBe("done");
    expect(scene.commands).toEqual(["play", "finish", "destroy"]);
    expect(settled.count).toBe(1);
  });

  it("仕上げ中のもう一度の早送りで、すぐに終える", async () => {
    // Arrange
    const { scene, settled, effect } = await playing();
    effect.skip();

    // Act
    effect.skip();

    // Assert
    expect(effect.state).toBe("done");
    expect(scene.commands).toEqual(["play", "finish", "destroy"]);
    expect(settled.count).toBe(1);
  });

  it("再生中に画面を離れたら、片付けて終わりの形にする", async () => {
    // Arrange
    const { scene, settled, effect } = await playing();

    // Act
    effect.destroy();

    // Assert
    expect(effect.state).toBe("done");
    expect(scene.commands).toEqual(["play", "destroy"]);
    expect(settled.count).toBe(1);
  });

  it.for([
    { name: "早送り", act: (run: Awaited<ReturnType<typeof playing>>) => run.effect.skip() },
    { name: "片付け", act: (run: Awaited<ReturnType<typeof playing>>) => run.effect.destroy() },
    { name: "演出からの終わりの知らせ", act: (run: Awaited<ReturnType<typeof playing>>) => run.scene.end() },
  ])("終わったあとの$nameでは、片付けも終わりの形も繰り返さない", async ({ act }) => {
    // Arrange
    const run = await playing();
    run.effect.destroy();

    // Act
    act(run);

    // Assert
    expect(run.effect.state).toBe("done");
    expect(run.scene.commands).toEqual(["play", "destroy"]);
    expect(run.settled.count).toBe(1);
  });
});

describe("演出の進み方（effects/runner.ts）: 描けなくなったとき", () => {
  it("再生を始められなければ、片付けて終わりの形にする", async () => {
    // Arrange
    const { scene, load, settled, effect } = start(new FakeScene({ fails: ["play"] }));

    // Act
    load.resolve(scene);
    await flush();

    // Assert
    expect(effect.state).toBe("done");
    expect(scene.commands).toEqual(["play", "destroy"]);
    expect(settled.count).toBe(1);
  });

  it("仕上げで投げたら、片付けて終わりの形にする", async () => {
    // Arrange
    const { scene, settled, effect } = await playing(new FakeScene({ fails: ["finish"] }));

    // Act
    effect.skip();

    // Assert
    expect(effect.state).toBe("done");
    expect(scene.commands).toEqual(["play", "finish", "destroy"]);
    expect(settled.count).toBe(1);
  });
});

describe("演出の進み方（effects/runner.ts）: 失敗をサーバーへ知らせる", () => {
  it("読み込めなかったら、演出の名前と、読み込みで失敗したことを添えて知らせる", async () => {
    // Arrange
    const { load, problems } = start();
    const failure = new Error("no webgl");

    // Act
    load.reject(failure);
    await flush();

    // Assert
    expect(problems).toEqual([{ kind: "effect", error: failure, detail: { effect: "test", stage: "load" } }]);
  });

  it("再生を始められなかったら、再生で失敗したことを知らせる", async () => {
    // Arrange
    const { scene, load, problems } = start(new FakeScene({ fails: ["play"] }));

    // Act
    load.resolve(scene);
    await flush();

    // Assert
    expect(problems).toEqual([
      { kind: "effect", error: new Error("描けない（play）"), detail: { effect: "test", stage: "play" } },
    ]);
  });

  it("再生の途中で描けなくなったら（context lost）、片付けて終わりの形にし、context が失われたことを知らせる", async () => {
    // Arrange
    const { scene, settled, problems, effect } = await playing();
    const lost = new Error("WebGL context lost");

    // Act
    scene.end(lost);

    // Assert
    expect(effect.state).toBe("done");
    expect(settled.count).toBe(1);
    expect(problems).toEqual([{ kind: "effect", error: lost, detail: { effect: "test", stage: "context" } }]);
  });

  it("仕上げで投げたら、仕上げで失敗したことを知らせる", async () => {
    // Arrange
    const { effect, problems } = await playing(new FakeScene({ fails: ["finish"] }));

    // Act
    effect.skip();

    // Assert
    expect(problems).toEqual([
      { kind: "effect", error: new Error("描けない（finish）"), detail: { effect: "test", stage: "finish" } },
    ]);
  });

  it("ふつうに終わった、早送りした、画面を離れたときは知らせない", async () => {
    // Arrange
    const ended = await playing();
    const skipped = await playing();
    const left = await playing();

    // Act
    ended.scene.end();
    skipped.effect.skip();
    skipped.effect.skip();
    left.effect.destroy();

    // Assert
    expect([...ended.problems, ...skipped.problems, ...left.problems]).toEqual([]);
  });
});

describe("演出を画面につなぐ（effects/runner.ts の bindEffect）", () => {
  it("画面のどこかをタップしたら早送りし、呼ぶ側にも知らせる", async () => {
    // Arrange
    const { scene, effect } = await playing();
    const page = new FakePage();
    const skipped = { count: 0 };

    // Act
    withPage(page, () => {
      bindEffect(effect, () => {
        skipped.count += 1;
      });
      page.tap();
    });

    // Assert
    expect(effect.state).toBe("finishing");
    expect(scene.commands).toEqual(["play", "finish"]);
    expect(skipped.count).toBe(1);
  });

  it("知らせる先がなくても早送りする", async () => {
    // Arrange
    const { effect } = await playing();
    const page = new FakePage();

    // Act
    withPage(page, () => {
      bindEffect(effect);
      page.tap();
    });

    // Assert
    expect(effect.state).toBe("finishing");
  });

  it.for([
    ["スクロール（指を置いて動かすと、取り消しが来る）", (page: FakePage) => page.scroll()],
    [
      "指を置いてから大きく動かして離す",
      (page: FakePage) => {
        page.fire("pointerdown", { ...PRIMARY, clientX: 10, clientY: 400 });
        page.fire("pointerup", { ...PRIMARY, clientX: 10, clientY: 300 });
      },
    ],
    [
      "右クリック",
      (page: FakePage) => {
        page.fire("pointerdown", { ...PRIMARY, button: 2, clientX: 10, clientY: 400 });
        page.fire("pointerup", { ...PRIMARY, button: 2, clientX: 10, clientY: 400 });
      },
    ],
    [
      "1本目の指を置いたまま、2本目の指を置いて離す",
      (page: FakePage) => {
        page.fire("pointerdown", { ...PRIMARY, clientX: 10, clientY: 400 });
        page.fire("pointerdown", { pointerId: 2, isPrimary: false, button: 0, clientX: 12, clientY: 400 });
        page.fire("pointerup", { pointerId: 2, isPrimary: false, button: 0, clientX: 12, clientY: 400 });
      },
    ],
  ] as const)("%s では早送りしない", async ([, touch]) => {
    // Arrange
    const { effect } = await playing();
    const page = new FakePage();

    // Act
    withPage(page, () => {
      bindEffect(effect);
      touch(page);
    });

    // Assert
    expect(effect.state).toBe("playing");
  });

  it("つなぐ前に置いた指を、つないだあとで離しても早送りしない（前の演出を終わらせたタップ）", async () => {
    // Arrange
    const { effect } = await playing();
    const page = new FakePage();

    // Act
    withPage(page, () => {
      page.fire("pointerdown", { ...PRIMARY, clientX: 10, clientY: 400 });
      bindEffect(effect);
      page.fire("pointerup", { ...PRIMARY, clientX: 10, clientY: 400 });
    });

    // Assert
    expect(effect.state).toBe("playing");
  });

  it("画面を隠したら、終わりの形にして片付ける（戻っても続きを動かさない）", async () => {
    // Arrange
    const { scene, settled, effect } = await playing();
    const page = new FakePage();

    // Act
    withPage(page, () => {
      bindEffect(effect);
      page.hide();
      page.show();
    });

    // Assert
    expect(effect.state).toBe("done");
    expect(scene.commands).toEqual(["play", "destroy"]);
    expect(settled.count).toBe(1);
  });

  it("画面を出した知らせだけでは、片付けない", async () => {
    // Arrange
    const { effect } = await playing();
    const page = new FakePage();

    // Act
    withPage(page, () => {
      bindEffect(effect);
      page.show();
    });

    // Assert
    expect(effect.state).toBe("playing");
  });

  it("画面を離れたら片付け、そのあとのタップや隠す知らせは受けない", async () => {
    // Arrange
    const { scene, settled, effect } = await playing();
    const page = new FakePage();
    const skipped = { count: 0 };

    // Act
    withPage(page, () => {
      const unbind = bindEffect(effect, () => {
        skipped.count += 1;
      });
      unbind();
      page.tap();
      page.hide();
    });

    // Assert
    expect(effect.state).toBe("done");
    expect(scene.commands).toEqual(["play", "destroy"]);
    expect(settled.count).toBe(1);
    expect(skipped.count).toBe(0);
  });

  it("つないでいるあいだだけ、画面に知らせの受け手（タップと、画面を隠す知らせ）を付ける", async () => {
    // Arrange
    const { effect } = await playing();
    const page = new FakePage();

    // Act
    const [during, after] = withPage(page, () => {
      const unbind = bindEffect(effect);
      const count = page.listening;
      unbind();
      return [count, page.listening];
    });

    // Assert: タップは指を置く、離す、取り消すの3つ
    expect(during).toBe(4);
    expect(after).toBe(0);
  });
});

describe("局面の移り変わりの種類（transition.ts）", () => {
  it.for([
    // 局面が変わらない、最初の局面は切り替えにしない
    [undefined, "lobby", null],
    ["betting", "betting", null],
    // 進む、開示、最終結果
    ["lobby", "waiting", "stage-forward"],
    ["titleShown", "betting", "stage-forward"],
    ["betting", "locked", "stage-forward"],
    ["locked", "revealed", "reveal"],
    ["revealed", "titleShown", "stage-forward"],
    ["revealed", "finished", "final"],
    ["waiting", "finished", "final"],
    // 取り消し、中断、もう一度遊ぶは戻る
    ["titleShown", "waiting", "stage-back"],
    ["revealed", "locked", "stage-back"],
    ["betting", "waiting", "stage-back"],
    // 曲名表示へ移るのが進むになるのは結果から次の曲へ移るときだけで、受付中や受付終了からの中断は戻る
    ["betting", "titleShown", "stage-back"],
    ["locked", "titleShown", "stage-back"],
    ["finished", "lobby", "stage-back"],
    // デモに入るのは進む、デモの開示は開示、やり直しと出るのは戻る
    ["lobby", "practicing", "stage-forward"],
    ["practicing", "practiceRevealed", "reveal"],
    ["practiceRevealed", "practicing", "stage-back"],
    ["practicing", "lobby", "stage-back"],
    ["practiceRevealed", "revealed", "stage-back"],
  ] as const)("%s → %s は %s", ([from, to, expected]) => {
    // Act
    const change = stageChange(from, to);

    // Assert
    expect(change).toBe(expected);
  });
});

describe("画面のタップ（dom.ts の onTap）", () => {
  /** 主な指を (10, 400) に置き、`dx` px 右へ動かして離す。 */
  const drag = (page: FakePage, dx: number) => {
    page.fire("pointerdown", { ...PRIMARY, clientX: 10, clientY: 400 });
    page.fire("pointerup", { ...PRIMARY, clientX: 10 + dx, clientY: 400 });
  };

  it.for([
    [15, 1],
    [16, 0],
  ] as const)("置いてから %i px 動かして離したら、%i 回タップとして呼ぶ", ([dx, expected]) => {
    // Arrange
    const page = new FakePage();
    const taps = { count: 0 };

    // Act
    withPage(page, () => {
      onTap(() => {
        taps.count += 1;
      });
      drag(page, dx);
    });

    // Assert
    expect(taps.count).toBe(expected);
  });

  it("2本目の指を置いたら、1本目の指をそのまま離してもタップにしない", () => {
    // Arrange
    const page = new FakePage();
    const taps = { count: 0 };

    // Act
    withPage(page, () => {
      onTap(() => {
        taps.count += 1;
      });
      page.fire("pointerdown", { ...PRIMARY, clientX: 10, clientY: 400 });
      page.fire("pointerdown", { pointerId: 2, isPrimary: false, button: 0, clientX: 80, clientY: 400 });
      page.fire("pointerup", { ...PRIMARY, clientX: 10, clientY: 400 });
    });

    // Assert
    expect(taps.count).toBe(0);
  });
});
