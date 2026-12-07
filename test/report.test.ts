/**
 * 画面で起きたエラーの知らせ（src/client/report.ts）。偽物は外の境界だけ: 送り先（送った本文を覚える）、
 * ネットワークの状態、いまのパス、タイマー（FakeTimers）、画面のイベント（FakePage）。
 */
import { notFound, redirect } from "@tanstack/react-router";
import { describe, expect, it } from "vite-plus/test";
import { BATCH_MS, createReporter, listenPage, PAGE_REPORT_MAX, reactProblem } from "../src/client/report";
import type { Problem, Reporter, ReporterDeps } from "../src/client/report";
import { CLIENT_BATCH_MAX, COUNT_MAX } from "../src/shared/report";
import type { ClientReport } from "../src/shared/report";
import { FakePage, FakeTimers, withPage } from "./fakes";

const TOKEN = "0b6c1f3e-2a4d-4e8f-9a1b-3c5d7e9f1a2b";
const BUILD = "0123456789ab";

/**
 * 知らせの送り先の偽物。送った本文（JSON）を順に覚える。`online` を書き換えてネットワークを切る、戻す。
 * ためた知らせは、`wait()` でためておく時間を進めると送られる。
 */
class FakeSender {
  online = true;
  path = "/room/0421";
  readonly bodies: string[] = [];
  broken = false;
  readonly timers = new FakeTimers();
  readonly deps: ReporterDeps = {
    send: (body) => {
      if (this.broken) throw new Error("beacon is broken");
      this.bodies.push(body);
    },
    online: () => this.online,
    path: () => this.path,
    after: this.timers.after,
    build: BUILD,
  };
  /** ためておく時間（BATCH_MS）を進める。 */
  wait(): void {
    this.timers.advance(BATCH_MS);
  }
  /** 送った知らせ（本文ごと）。 */
  get sent(): ClientReport[][] {
    return this.bodies.map((body) => (JSON.parse(body) as { reports: ClientReport[] }).reports);
  }
}

function reporter() {
  const sender = new FakeSender();
  return { sender, reporter: createReporter(sender.deps) };
}

/** `count` 個の、文の違う（指紋の違う）知らせ。 */
function distinct(count: number): Problem[] {
  return Array.from({ length: count }, (_, i) => ({
    kind: "error",
    error: failure(`boom ${String.fromCodePoint(97 + i)}`),
  }));
}

/** 投げられたもの。スタックは決めた文にする。 */
function failure(message: string, stack = `Error: ${message}\n    at f (https://party.example/assets/a.js:1:2)`) {
  return Object.assign(new Error(message), { stack });
}

describe("画面のエラーの知らせ（report.ts）: 送るもの", () => {
  it("投げられた例外を、種類、文、スタック、パス、ビルドの ID にして、ためておく時間のあとに送る", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const error = failure("boom");
    page.report({ kind: "error", error });
    const before = sender.bodies.length;

    // Act
    sender.wait();

    // Assert
    expect(before).toBe(0);
    expect(sender.sent).toEqual([
      [{ kind: "error", message: "boom", stack: error.stack, path: "/room/0421", build: BUILD }],
    ]);
  });

  it("決まった形の小さな値（WebSocket の close の番号など）を添える", () => {
    // Arrange
    const { sender, reporter: page } = reporter();

    // Act
    page.report({ kind: "socket", error: "socket closed (1011)", detail: { code: 1011 } });
    sender.wait();

    // Assert
    expect(sender.sent).toEqual([
      [{ kind: "socket", message: "socket closed (1011)", path: "/room/0421", detail: { code: 1011 }, build: BUILD }],
    ]);
  });

  it.for([
    ["文字", "plain text", "plain text"],
    ["オブジェクト", { reason: "x" }, '{"reason":"x"}'],
    ["undefined", undefined, "undefined"],
    ["null", null, "null"],
    ["文のない例外", { message: "" }, "(no message)"],
    [
      "循環するオブジェクト",
      (() => {
        const loop: Record<string, unknown> = {};
        loop.self = loop;
        return loop;
      })(),
      "[object Object]",
    ],
  ] as const)("Error でないもの（%s）は文にする", ([, error, message]) => {
    // Arrange
    const { sender, reporter: page } = reporter();

    // Act
    page.report({ kind: "unhandledrejection", error });
    sender.wait();

    // Assert
    expect(sender.sent[0]![0]).toMatchObject({ kind: "unhandledrejection", message });
  });

  it("http、ws の URL のクエリも、いくつあっても消し、大文字の ID も消す", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const upper = TOKEN.toUpperCase();

    // Act
    page.report({
      kind: "error",
      error: failure(`http://a.example/x?token=1 and ws://b.example/y?token=2 ${upper} ${TOKEN}`, ""),
    });
    sender.wait();

    // Assert
    expect(sender.sent[0]![0]!.message).toBe("http://a.example/x and ws://b.example/y [id] [id]");
  });

  it("文とスタックは上限の長さに切る", () => {
    // Arrange
    const { sender, reporter: page } = reporter();

    // Act
    page.report({ kind: "error", error: failure("m".repeat(1000), "s".repeat(10_000)) });
    sender.wait();

    // Assert
    const [sent] = sender.sent[0]!;

    expect(sent!.message).toHaveLength(300);
    expect(sent!.stack).toHaveLength(4096);
  });

  it("パスだけを送り、クエリとハッシュは送らない", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    sender.path = "/room/0421?perf=1#top";

    // Act
    page.report({ kind: "error", error: failure("boom") });
    sender.wait();

    // Assert
    expect(sender.sent[0]![0]!.path).toBe("/room/0421");
  });

  it("文とスタックから、URL のクエリと参加証の形の文字を消す", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const error = failure(
      `WebSocket failed: wss://party.example/parties/room/0421?memberId=m1&token=${TOKEN}`,
      `Error\n    at open (https://party.example/assets/a.js:1:2) token=${TOKEN}`,
    );

    // Act
    page.report({ kind: "error", error });
    sender.wait();

    // Assert
    expect(sender.bodies.join("")).not.toContain(TOKEN);
    expect(sender.sent[0]![0]).toMatchObject({
      message: "WebSocket failed: wss://party.example/parties/room/0421",
      stack: "Error\n    at open (https://party.example/assets/a.js:1:2) token=[redacted]",
    });
  });
});

describe("画面のエラーの知らせ（report.ts）: 送らないもの", () => {
  it(`1 つの画面で送る、指紋の違う知らせは ${PAGE_REPORT_MAX} 件まで`, () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const problems = distinct(PAGE_REPORT_MAX + 3);

    // Act
    for (const problem of problems) page.report(problem);
    sender.wait();
    page.flush();

    // Assert
    expect(sender.sent.flat().map(({ message }) => message)).toEqual(
      problems.slice(0, PAGE_REPORT_MAX).map(({ error }) => (error as Error).message),
    );
  });

  it("同じ指紋（種類、ならした文、スタックのファイル）の知らせは 1 件にまとめ、送る前に起きた回数を count に数える", () => {
    // Arrange
    const { sender, reporter: page } = reporter();

    // Act
    page.report({ kind: "error", error: failure("boom 1") });
    page.report({
      kind: "error",
      error: failure("boom 2", "Error: boom\n    at g (https://other.example/assets/a-XyZ98765.js:9:9)"),
    });
    page.report({ kind: "error", error: failure("boom 3") });
    sender.wait();

    // Assert
    expect(sender.sent.flat().map(({ message, count }) => ({ message, count }))).toEqual([
      { message: "boom 1", count: 3 },
    ]);
  });

  it("スタックのファイルか種類が違えば、同じ文でも別に送る", () => {
    // Arrange
    const { sender, reporter: page } = reporter();

    // Act
    page.report({ kind: "error", error: failure("boom") });
    page.report({ kind: "error", error: failure("boom", "another stack") });
    page.report({ kind: "unhandledrejection", error: failure("boom") });
    sender.wait();

    // Assert
    expect(sender.sent.flat().map(({ kind, stack }) => [kind, Boolean(stack?.includes("a.js"))])).toEqual([
      ["error", true],
      ["error", false],
      ["unhandledrejection", true],
    ]);
  });

  it("送ったあとに同じ指紋の知らせが起きても、もう送らない", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    page.report({ kind: "error", error: failure("boom") });
    sender.wait();

    // Act
    page.report({ kind: "error", error: failure("boom") });
    sender.wait();
    page.flush();

    // Assert
    expect(sender.sent).toEqual([[expect.objectContaining({ message: "boom" })]]);
    expect(sender.sent[0]![0]!.count).toBeUndefined();
  });

  it(`回数は ${COUNT_MAX} で止める`, () => {
    // Arrange
    const { sender, reporter: page } = reporter();

    // Act
    for (let i = 0; i < COUNT_MAX + 5; i += 1) page.report({ kind: "error", error: failure("boom") });
    sender.wait();

    // Assert
    expect(sender.sent[0]![0]!.count).toBe(COUNT_MAX);
  });

  it("同じ例外（オブジェクト）は、いくつの口から届いても、最初の口の種類で 1 回だけ数える", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const error = failure("boom");

    // Act
    page.report({ kind: "unhandledrejection", error });
    page.report({ kind: "error", error });
    page.report({ kind: "unhandledrejection", error });
    sender.wait();

    // Assert
    expect(sender.sent).toEqual([[expect.objectContaining({ kind: "unhandledrejection", message: "boom" })]]);
    expect(sender.sent[0]![0]!.count).toBeUndefined();
  });

  it("React の口でない知らせは、包んだ元（cause）が知らせ済みでも別の例外として送る", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const cause = failure("network down");
    page.report({ kind: "unhandledrejection", error: cause });

    // Act
    page.report({ kind: "error", error: Object.assign(failure("save failed"), { cause }) });
    sender.wait();

    // Assert
    expect(sender.sent.flat().map(({ message }) => message)).toEqual(["network down", "save failed"]);
  });

  it.for([
    ["よそのスクリプトの Script error.", () => ({ message: "Script error.", stack: "" })],
    ["拡張機能のスクリプト", () => failure("x", "Error\n    at chrome-extension://abc/content.js:1:2")],
    ["Firefox の拡張機能", () => failure("x", "f@moz-extension://abc/content.js:1:2")],
  ] as const)("%s は送らず、上限の数にも数えない", ([, make]) => {
    // Arrange
    const { sender, reporter: page } = reporter();

    // Act
    for (let i = 0; i < PAGE_REPORT_MAX; i += 1) page.report({ kind: "error", error: make() });
    page.report({ kind: "error", error: failure("ours") });
    sender.wait();

    // Assert
    expect(sender.sent.flat().map(({ message }) => message)).toEqual(["ours"]);
  });

  it.for([
    ["Script error（ピリオドなし）", "Script error", false],
    ["文の中ほどの Script error.", "Not a Script error.", true],
    ["Script error. のあとに続きがある", "Script error. in a.js", true],
  ] as const)("スタックのない %s を送るか: %s", ([, message, sent]) => {
    // Arrange
    const { sender, reporter: page } = reporter();

    // Act
    page.report({ kind: "error", error: { message } });
    sender.wait();

    // Assert
    expect(sender.bodies.length > 0).toBe(sent);
  });

  it("長いパスは 200 文字に切り、パスがなければ / にする", () => {
    // Arrange
    const { sender, reporter: page } = reporter();

    // Act
    sender.path = `/${"p".repeat(300)}`;
    page.report({ kind: "error", error: failure("long") });
    sender.path = "?only=query";
    page.report({ kind: "error", error: failure("empty") });
    sender.wait();

    // Assert
    expect(sender.sent.flat().map(({ path }) => path)).toEqual([`/${"p".repeat(199)}`, "/"]);
  });

  it("送れなくても投げず、送り直さない", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    sender.broken = true;
    page.report({ kind: "error", error: failure("lost") });
    sender.wait();
    sender.broken = false;

    // Act
    page.flush();
    page.report({ kind: "error", error: failure("next") });
    sender.wait();

    // Assert
    expect(sender.sent.flat().map(({ message }) => message)).toEqual(["next"]);
  });

  it("いまのパスを読めなくても投げない", () => {
    // Arrange
    const sender = new FakeSender();
    const page = createReporter({
      ...sender.deps,
      path: () => {
        throw new Error("no location");
      },
    });

    // Act
    const act = () => page.report({ kind: "error", error: failure("boom") });

    // Assert
    expect(act).not.toThrow();

    sender.wait();

    expect(sender.bodies).toEqual([]);
  });
});

describe("画面のエラーの知らせ（report.ts）: オフラインのとき", () => {
  it("オフラインのあいだはためておき、戻ったら（flush）まとめて 1 回で送る", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    sender.online = false;
    page.report({ kind: "error", error: failure("a") });
    page.report({ kind: "effect", error: failure("b"), detail: { effect: "winner", stage: "load" } });
    page.report({ kind: "route", error: failure("c") });
    sender.wait();
    const before = sender.bodies.length;

    // Act
    sender.online = true;
    page.flush();
    page.flush();

    // Assert
    expect(before).toBe(0);
    expect(sender.sent.map((batch) => batch.map(({ message }) => message))).toEqual([["a", "b", "c"]]);
  });

  it("WebSocket の知らせは、オフラインなら捨てる（オフラインで切れるのは当たり前）", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    sender.online = false;
    page.report({ kind: "socket", error: "socket reconnect failing (1006)", detail: { code: 1006, tries: 5 } });

    // Act
    sender.online = true;
    page.flush();
    const afterFlush = sender.bodies.length;
    page.report({ kind: "socket", error: "socket reconnect failing (1006)", detail: { code: 1006, tries: 5 } });
    sender.wait();

    // Assert
    expect(afterFlush).toBe(0);
    expect(sender.sent).toEqual([
      [
        {
          kind: "socket",
          message: "socket reconnect failing (1006)",
          path: "/room/0421",
          detail: { code: 1006, tries: 5 },
          build: BUILD,
        },
      ],
    ]);
  });

  it("要素の読み込みの失敗は、オフラインなら捨てる（オフラインで読めないのは当たり前）", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    sender.online = false;
    page.report({ kind: "resource", error: { message: "/assets/felt.webp" }, detail: { tag: "img" } });

    // Act
    sender.online = true;
    page.flush();
    sender.wait();

    // Assert
    expect(sender.bodies).toEqual([]);
  });

  it("ためるものがなければ、flush では何も送らない", () => {
    // Arrange
    const { sender, reporter: page } = reporter();

    // Act
    page.flush();

    // Assert
    expect(sender.bodies).toEqual([]);
  });
});

describe("画面のエラーの知らせ（report.ts）: 画面のイベント（listenPage）", () => {
  it("window の error の例外を送る", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const screen = new FakePage();
    const error = failure("render failed");

    // Act
    withPage(screen, () => {
      listenPage(page);
      screen.fire("error", { error, message: "Uncaught Error: render failed" });
    });
    sender.wait();

    // Assert
    expect(sender.sent).toEqual([
      [{ kind: "error", message: "render failed", stack: error.stack, path: "/room/0421", build: BUILD }],
    ]);
  });

  it("例外の渡らない error は、文と場所（ファイル、行、列）を送る", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const screen = new FakePage();

    // Act
    withPage(screen, () => {
      listenPage(page);
      screen.fire("error", { message: "oops", filename: "https://party.example/assets/a.js", lineno: 3, colno: 9 });
    });
    sender.wait();

    // Assert
    expect(sender.sent[0]![0]).toMatchObject({ message: "oops", stack: "https://party.example/assets/a.js:3:9" });
  });

  it("何も載っていない error は、文なしとして送る", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const screen = new FakePage();

    // Act
    withPage(screen, () => {
      listenPage(page);
      screen.fire("error");
    });
    sender.wait();

    // Assert
    expect(sender.sent).toEqual([[{ kind: "error", message: "(no message)", path: "/room/0421", build: BUILD }]]);
  });

  it("よそのスクリプトの error（Script error.、場所なし）は送らない", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const screen = new FakePage();

    // Act
    withPage(screen, () => {
      listenPage(page);
      screen.fire("error", { error: null, message: "Script error.", filename: "", lineno: 0, colno: 0 });
    });
    sender.wait();

    // Assert
    expect(sender.bodies).toEqual([]);
  });

  it("受け手のない Promise の失敗（unhandledrejection）の理由を送る", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const screen = new FakePage();

    // Act
    withPage(screen, () => {
      listenPage(page);
      screen.fire("unhandledrejection", { reason: failure("fetch failed") });
    });
    sender.wait();

    // Assert
    expect(sender.sent[0]![0]).toMatchObject({ kind: "unhandledrejection", message: "fetch failed" });
  });

  it.for([
    ["ネットワークが戻った（online）", (screen: FakePage) => screen.fire("online")],
    ["画面を閉じる（pagehide）", (screen: FakePage) => screen.fire("pagehide")],
    ["画面が裏に回った", (screen: FakePage) => screen.hide()],
  ] as const)("%s ときに、ためていた知らせを送る", ([, act]) => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const screen = new FakePage();
    sender.online = false;

    // Act
    withPage(screen, () => {
      listenPage(page);
      page.report({ kind: "error", error: failure("queued") });
      sender.online = true;
      act(screen);
    });

    // Assert
    expect(sender.sent.flat().map(({ message }) => message)).toEqual(["queued"]);
  });

  it("画面が出た知らせでは送らない", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const screen = new FakePage();
    sender.online = false;

    // Act
    withPage(screen, () => {
      listenPage(page);
      page.report({ kind: "error", error: failure("queued") });
      screen.show();
    });

    // Assert
    expect(sender.bodies).toEqual([]);
  });

  it("外したら知らせの受け手を残さず、そのあとの error は送らない", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const screen = new FakePage();

    // Act
    const listening = withPage(screen, () => {
      const stop = listenPage(page);
      stop();
      screen.fire("error", { error: failure("after") });
      return screen.listening;
    });
    sender.wait();

    // Assert
    expect(listening).toBe(0);
    expect(sender.bodies).toEqual([]);
  });
});

/** 要素で起きた読み込みの失敗（error）を、window へ届ける（捕まえる段で window を通る）。 */
function failLoading(screen: FakePage, element: Record<string, string>): void {
  const event = new Event("error");
  Object.defineProperty(event, "target", { value: element });
  screen.window.dispatchEvent(event);
}

describe("画面のエラーの知らせ（report.ts）: 読み込みの失敗", () => {
  it.for([
    [
      "script",
      { tagName: "SCRIPT", src: "https://party.example/assets/index-AbC12345.js?v=1#x" },
      "/assets/index-AbC12345.js",
    ],
    ["link", { tagName: "LINK", href: "https://party.example/assets/app-B0okxmrL.css" }, "/assets/app-B0okxmrL.css"],
    ["img", { tagName: "IMG", currentSrc: "", src: "https://party.example/assets/felt.webp" }, "/assets/felt.webp"],
    ["other", { tagName: "audio", src: "https://party.example" }, "/"],
    ["script", { tagName: "script", src: "http://127.0.0.1:5175/src/client.tsx" }, "/src/client.tsx"],
  ] as const)("読み込めなかった要素（%s）は、種類とパスだけを 1 回知らせる", ([tag, element, message]) => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const screen = new FakePage();

    // Act
    withPage(screen, () => {
      listenPage(page);
      failLoading(screen, element);
    });
    sender.wait();

    // Assert
    expect(sender.sent).toEqual([[{ kind: "resource", message, path: "/room/0421", detail: { tag }, build: BUILD }]]);
  });

  it.for([
    ["拡張機能", { tagName: "SCRIPT", src: "chrome-extension://abc/content.js" }],
    ["data: の URL", { tagName: "IMG", src: "data:image/png;base64,AAAA" }],
    ["URL のない要素", { tagName: "IMG" }],
    ["blob: の URL（中に https:// を含む）", { tagName: "IMG", src: "blob:https://party.example/1b2c" }],
  ] as const)("%s の読み込みの失敗は知らせない", ([, element]) => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const screen = new FakePage();

    // Act
    withPage(screen, () => {
      listenPage(page);
      failLoading(screen, element);
    });
    sender.wait();

    // Assert
    expect(sender.bodies).toEqual([]);
  });

  it("import() の読み込みの失敗（vite:preloadError）は chunk としてすぐ送り、同じ例外がそのあと投げられても数えない", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const screen = new FakePage();
    const error = failure("Failed to fetch dynamically imported module: https://party.example/assets/hit-AbC12345.js");

    // Act
    withPage(screen, () => {
      listenPage(page);
      screen.fire("vite:preloadError", { payload: error });
      screen.fire("unhandledrejection", { reason: error });
    });
    const immediately = sender.bodies.length;
    sender.wait();

    // Assert
    expect(immediately).toBe(1);
    expect(sender.sent).toEqual([
      [
        {
          kind: "chunk",
          message: "Failed to fetch dynamically imported module: https://party.example/assets/hit-AbC12345.js",
          stack: error.stack,
          path: "/room/0421",
          build: BUILD,
        },
      ],
    ]);
  });
});

describe("画面のエラーの知らせ（report.ts）: まとめて送る", () => {
  it("ためておく時間のあいだに起きた知らせを、1 回で送る", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    for (const problem of distinct(3)) page.report(problem);

    // Act
    sender.timers.advance(BATCH_MS - 1);
    const early = sender.bodies.length;
    sender.timers.advance(1);

    // Assert
    expect(early).toBe(0);
    expect(sender.sent.map((batch) => batch.length)).toEqual([3]);
  });

  it("送ったあとの知らせは、次のためておく時間のあとに送る", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const [first, second] = distinct(2);
    page.report(first!);
    sender.wait();

    // Act
    page.report(second!);
    sender.wait();

    // Assert
    expect(sender.sent.map((batch) => batch.length)).toEqual([1, 1]);
  });

  it.for<[string, Problem]>([
    ["経路の画面", { kind: "route", error: failure("loader failed") }],
    ["import() の読み込みの失敗", { kind: "chunk", error: failure("Failed to fetch dynamically imported module") }],
    ["React が投げ出した例外", { kind: "react", error: failure("render failed"), detail: { phase: "uncaught" } }],
  ])("画面が続けられない知らせ（%s）は、ためていた知らせと一緒にすぐ送る", ([, urgent]) => {
    // Arrange
    const { sender, reporter: page } = reporter();
    page.report({ kind: "error", error: failure("earlier") });

    // Act
    page.report(urgent);

    // Assert
    expect(sender.sent.map((batch) => batch.map(({ kind }) => kind))).toEqual([["error", urgent.kind]]);
  });

  it("React が立て直した例外（recoverable）は、ためておく", () => {
    // Arrange
    const { sender, reporter: page } = reporter();

    // Act
    page.report({ kind: "react", error: failure("hydration mismatch"), detail: { phase: "recoverable" } });

    // Assert
    expect(sender.bodies).toEqual([]);
  });

  it(`ためた数が 1 回で送れる上限（${CLIENT_BATCH_MAX}）になったら、すぐ送る`, () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const problems = distinct(CLIENT_BATCH_MAX);
    for (const problem of problems.slice(0, -1)) page.report(problem);
    const before = sender.bodies.length;

    // Act
    page.report(problems.at(-1)!);

    // Assert
    expect(before).toBe(0);
    expect(sender.sent.map((batch) => batch.length)).toEqual([CLIENT_BATCH_MAX]);
  });

  it("オフラインのあいだは、時間がたっても、すぐ送る知らせでも送らず、戻ったら送る", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const screen = new FakePage();
    sender.online = false;

    // Act
    const before = withPage(screen, () => {
      listenPage(page);
      page.report({ kind: "error", error: failure("a") });
      page.report({ kind: "route", error: failure("b") });
      sender.wait();
      const offline = sender.bodies.length;
      sender.online = true;
      screen.fire("online");
      return offline;
    });

    // Assert
    expect(before).toBe(0);
    expect(sender.sent.map((batch) => batch.map(({ message }) => message))).toEqual([["a", "b"]]);
  });
});

/** 端末の入口（src/client.tsx）と同じく、React の口で受けた例外を知らせる。 */
function reactHook(page: Reporter, phase: "caught" | "uncaught" | "recoverable", error: unknown): void {
  const problem = reactProblem(phase, error);
  if (problem) page.report(problem);
}

describe("画面のエラーの知らせ（report.ts）: React の口と、同じ例外がいくつもの口に届く順", () => {
  it("経路の境界が受けた例外（onCaughtError → 経路の画面の effect）は、経路の画面の知らせ（route）として 1 回だけすぐ送る", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const error = failure("render failed");

    // Act
    reactHook(page, "caught", error);
    page.report({ kind: "route", error });
    sender.wait();

    // Assert
    expect(sender.sent).toEqual([[expect.objectContaining({ kind: "route", message: "render failed" })]]);
    expect(sender.sent[0]![0]!.detail).toBeUndefined();
  });

  it("境界のない例外（onUncaughtError → reportError が出す window の error）は、react の uncaught として 1 回だけすぐ送る", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const screen = new FakePage();
    const error = failure("shell failed");

    // Act
    withPage(screen, () => {
      listenPage(page);
      reactHook(page, "uncaught", error);
      screen.fire("error", { error, message: "Uncaught Error: shell failed" });
    });
    const immediately = sender.sent;
    sender.wait();

    // Assert
    expect(immediately).toEqual([
      [expect.objectContaining({ kind: "react", message: "shell failed", detail: { phase: "uncaught" } })],
    ]);
    expect(sender.bodies).toHaveLength(1);
  });

  it.for([
    ["立て直した知らせが先", ["recoverable", "caught"]],
    ["境界が受けた知らせが先", ["caught", "recoverable"]],
  ] as const)(
    "hydration で投げて React が包み直した例外（cause）と元の例外は、先に届いた口の種類で 1 回だけ数える（%s）",
    ([, order]) => {
      // Arrange
      const { sender, reporter: page } = reporter();
      const thrown = failure("hydration render failed");
      const wrapped = Object.assign(new Error("There was an error while hydrating."), { cause: thrown });

      // Act
      for (const phase of order) reactHook(page, phase, phase === "recoverable" ? wrapped : thrown);
      sender.wait();

      // Assert
      expect(sender.sent.flat().map(({ kind }) => kind)).toEqual([order[0] === "caught" ? "route" : "react"]);
    },
  );

  it("hydration の食い違い（onRecoverableError）は、react の recoverable としてためて送る", () => {
    // Arrange
    const { sender, reporter: page } = reporter();

    // Act
    reactHook(
      page,
      "recoverable",
      failure("Hydration failed because the server rendered text didn't match the client."),
    );
    sender.wait();

    // Assert
    expect(sender.sent).toEqual([[expect.objectContaining({ kind: "react", detail: { phase: "recoverable" } })]]);
  });

  it("経路の「見つかりません」と移動（notFound、redirect）は、境界が受けても知らせない", () => {
    // Act
    const problems = [notFound(), redirect({ to: "/" })].map((thrown) => reactProblem("caught", thrown));

    // Assert
    expect(problems).toEqual([null, null]);
  });
});
