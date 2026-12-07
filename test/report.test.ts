/**
 * 画面で起きたエラーの知らせ（src/client/report.ts）。偽物は外の境界だけ: 送り先（送った本文を覚える）、
 * ネットワークの状態、いまのパス、画面のイベント（FakePage）。
 */
import { describe, expect, it } from "vite-plus/test";
import { createReporter, listenPage, PAGE_REPORT_MAX } from "../src/client/report";
import type { ReporterDeps } from "../src/client/report";
import type { ClientReport } from "../src/shared/report";
import { FakePage, withPage } from "./fakes";

const TOKEN = "0b6c1f3e-2a4d-4e8f-9a1b-3c5d7e9f1a2b";

/** 知らせの送り先の偽物。送った本文（JSON）を順に覚える。`online` を書き換えてネットワークを切る、戻す。 */
class FakeSender {
  online = true;
  path = "/room/0421";
  readonly bodies: string[] = [];
  broken = false;
  readonly deps: ReporterDeps = {
    send: (body) => {
      if (this.broken) throw new Error("beacon is broken");
      this.bodies.push(body);
    },
    online: () => this.online,
    path: () => this.path,
  };
  /** 送った知らせ（本文ごと）。 */
  get sent(): ClientReport[][] {
    return this.bodies.map((body) => (JSON.parse(body) as { reports: ClientReport[] }).reports);
  }
}

function reporter() {
  const sender = new FakeSender();
  return { sender, reporter: createReporter(sender.deps) };
}

/** 投げられたもの。スタックは決めた文にする。 */
function failure(message: string, stack = `Error: ${message}\n    at f (https://party.example/assets/a.js:1:2)`) {
  return Object.assign(new Error(message), { stack });
}

describe("画面のエラーの知らせ（report.ts）: 送るもの", () => {
  it("投げられた例外を、種類、文、スタック、パスにしてすぐ送る", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    const error = failure("boom");

    // Act
    page.report({ kind: "error", error });

    // Assert
    expect(sender.sent).toEqual([[{ kind: "error", message: "boom", stack: error.stack, path: "/room/0421" }]]);
  });

  it("決まった形の小さな値（WebSocket の close の番号など）を添える", () => {
    // Arrange
    const { sender, reporter: page } = reporter();

    // Act
    page.report({ kind: "socket", error: "socket closed (1011)", detail: { code: 1011 } });

    // Assert
    expect(sender.sent).toEqual([
      [{ kind: "socket", message: "socket closed (1011)", path: "/room/0421", detail: { code: 1011 } }],
    ]);
  });

  it.for([
    ["文字", "plain text", "plain text"],
    ["オブジェクト", { reason: "x" }, '{"reason":"x"}'],
    ["undefined", undefined, "undefined"],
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

    // Assert
    expect(sender.sent[0]![0]!.message).toBe("http://a.example/x and ws://b.example/y [id] [id]");
  });

  it("文とスタックは上限の長さに切る", () => {
    // Arrange
    const { sender, reporter: page } = reporter();

    // Act
    page.report({ kind: "error", error: failure("m".repeat(1000), "s".repeat(10_000)) });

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

    // Assert
    expect(sender.bodies.join("")).not.toContain(TOKEN);
    expect(sender.sent[0]![0]).toMatchObject({
      message: "WebSocket failed: wss://party.example/parties/room/0421",
      stack: "Error\n    at open (https://party.example/assets/a.js:1:2) token=[redacted]",
    });
  });
});

describe("画面のエラーの知らせ（report.ts）: 送らないもの", () => {
  it(`1 つの画面で送るのは ${PAGE_REPORT_MAX} 件まで`, () => {
    // Arrange
    const { sender, reporter: page } = reporter();

    // Act
    for (let i = 0; i < 8; i += 1) page.report({ kind: "error", error: failure(`boom ${i}`) });

    // Assert
    expect(sender.sent.flat().map(({ message }) => message)).toEqual([
      "boom 0",
      "boom 1",
      "boom 2",
      "boom 3",
      "boom 4",
    ]);
  });

  it("同じ種類と文の知らせは 1 回だけ送る（種類が違えば別に送る）", () => {
    // Arrange
    const { sender, reporter: page } = reporter();

    // Act
    page.report({ kind: "error", error: failure("boom") });
    page.report({ kind: "error", error: failure("boom", "another stack") });
    page.report({ kind: "unhandledrejection", error: failure("boom") });

    // Assert
    expect(sender.sent.flat().map(({ kind }) => kind)).toEqual(["error", "unhandledrejection"]);
  });

  it.for([
    ["よそのスクリプトの Script error.", { message: "Script error.", stack: "" }],
    ["拡張機能のスクリプト", failure("x", "Error\n    at chrome-extension://abc/content.js:1:2")],
    ["Firefox の拡張機能", failure("x", "f@moz-extension://abc/content.js:1:2")],
  ] as const)("%s は送らず、上限の数にも数えない", ([, error]) => {
    // Arrange
    const { sender, reporter: page } = reporter();

    // Act
    for (let i = 0; i < PAGE_REPORT_MAX; i += 1) page.report({ kind: "error", error });
    page.report({ kind: "error", error: failure("ours") });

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

    // Assert
    expect(sender.sent.flat().map(({ path }) => path)).toEqual([`/${"p".repeat(199)}`, "/"]);
  });

  it("送れなくても投げず、送り直さない", () => {
    // Arrange
    const { sender, reporter: page } = reporter();
    sender.broken = true;
    page.report({ kind: "error", error: failure("lost") });
    sender.broken = false;

    // Act
    page.flush();
    page.report({ kind: "error", error: failure("next") });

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
    const before = sender.bodies.length;

    // Act
    sender.online = true;
    page.flush();
    page.flush();

    // Assert
    expect(before).toBe(0);
    expect(sender.sent.map((batch) => batch.map(({ message }) => message))).toEqual([["a", "b"]]);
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

    // Assert
    expect(afterFlush).toBe(0);
    expect(sender.sent).toEqual([
      [
        {
          kind: "socket",
          message: "socket reconnect failing (1006)",
          path: "/room/0421",
          detail: { code: 1006, tries: 5 },
        },
      ],
    ]);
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

    // Assert
    expect(sender.sent).toEqual([
      [{ kind: "error", message: "render failed", stack: error.stack, path: "/room/0421" }],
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

    // Assert
    expect(sender.sent).toEqual([[{ kind: "error", message: "(no message)", path: "/room/0421" }]]);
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

    // Assert
    expect(listening).toBe(0);
    expect(sender.bodies).toEqual([]);
  });
});
