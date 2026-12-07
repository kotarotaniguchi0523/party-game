/** 知らせの共有の決まり（src/shared/report.ts）のうち、指紋、ならした文、数えるパス。端末とサーバーが同じ値を作る。 */
import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";
import {
  CLIENT_BATCH_MAX,
  ClientReportsSchema,
  fingerprintOf,
  normalizeMessage,
  routeOf,
  stackFiles,
} from "../src/shared/report";

const STACK = [
  "TypeError: x is undefined",
  "    at render (https://party-game.example.workers.dev/assets/Room-AbCd1234.js:12:345)",
  "    at b (https://party-game.example.workers.dev/assets/index-Zz_9-xY12.js:1:99)",
  "    at c (https://party-game.example.workers.dev/assets/vendor-12345678.js:1:1)",
  "    at d (https://party-game.example.workers.dev/assets/other-12345678.js:1:1)",
].join("\n");

describe("stackFiles", () => {
  it.for([
    {
      name: "上の3つだけを、オリジン、ハッシュ、行と列なしで",
      stack: STACK,
      files: ["/assets/Room.js", "/assets/index.js", "/assets/vendor.js"],
    },
    {
      name: "Safari と Firefox の形（名前@URL）",
      stack: "render@https://a.example/assets/Room-AbCd1234.js:12:345",
      files: ["/assets/Room.js"],
    },
    {
      name: "ハッシュのない名前はそのまま",
      stack: "at a (https://a.example/src/client/report.ts:1:2)",
      files: ["/src/client/report.ts"],
    },
    {
      name: "http の URL も読む",
      stack: "at a (http://localhost/assets/Room-AbCd1234.js:1:2)",
      files: ["/assets/Room.js"],
    },
    { name: "オリジンのない行も読む", stack: "at a (/assets/Room-AbCd1234.mjs:1:2)", files: ["/assets/Room.mjs"] },
    {
      name: "名前の途中の拡張子の前は、ハッシュとして消さない",
      stack: "at a (https://a.example/assets/room-abcdefgh.ts.js:1:2)",
      files: ["/assets/room-abcdefgh.ts.js"],
    },
    { name: "ファイルのない行は読まない", stack: "Error: boom\n    at <anonymous>", files: [] },
    { name: "スタックがなければ空", stack: undefined, files: [] },
  ])("$name", ({ stack, files }) => {
    // Act
    const result = stackFiles(stack);

    // Assert
    expect(result).toEqual(files);
  });
});

describe("normalizeMessage", () => {
  it.for([
    {
      name: "数を N に、空白を 1 つに、前後を切る",
      message: "  close 1006  after\n3 tries ",
      normalized: "close N after N tries",
    },
    {
      name: "URL のクエリを消す",
      message: "failed https://a.example/x?token=abc",
      normalized: "failed https://a.example/x",
    },
    {
      name: "ID の形の文字を消す",
      message: "member 123e4567-e89b-12d3-a456-426614174000 left",
      normalized: "member [id] left",
    },
    { name: "120 文字で切る", message: "a".repeat(300), normalized: "a".repeat(120) },
  ])("$name", ({ message, normalized }) => {
    // Act
    const result = normalizeMessage(message);

    // Assert
    expect(result).toBe(normalized);
  });
});

describe("fingerprintOf", () => {
  const base = { kind: "error", message: "x is undefined", stack: STACK } as const;

  it("16 文字の 16 進", () => {
    // Act
    const print = fingerprintOf(base);

    // Assert
    expect(print).toMatch(/^[\da-f]{16}$/u);
  });

  // 指紋は Analytics Engine に 3 か月残る。作り方を変えると、前の値とつながらなくなる
  it.for([
    {
      report: { ...base, stack: "TypeError: x\n    at render (https://a.example/assets/Room-AbCd1234.js:12:345)" },
      print: "6c6a20b3d2433f65",
    },
    { report: { kind: "socket", message: "close 1006", detail: { code: 1006, tries: 2 } }, print: "69856b0816d07e88" },
    {
      report: { kind: "effect", message: "boom", detail: { effect: "coin-rain", stage: "play" } },
      print: "cfef1b648a030764",
    },
    { report: { kind: "error", message: "acn" }, print: "003b89b08876b898" },
  ] as const)("決まった値になる: $print", ({ report, print }) => {
    // Act
    const result = fingerprintOf(report);

    // Assert
    expect(result).toBe(print);
  });

  it("ビルドが変わっても（ハッシュ、行、オリジン）同じ", () => {
    // Arrange
    const other = STACK.replace("Room-AbCd1234.js:12:345", "Room-Qq998877.js:40:2").replaceAll(
      "party-game.example",
      "party-game-staging.example",
    );

    // Act
    const print = fingerprintOf({ ...base, stack: other });

    // Assert
    expect(print).toBe(fingerprintOf(base));
  });

  it("文の中の数と、毎回変わる小さな値（tries、ms）が違っても同じ", () => {
    // Act
    const prints = [
      fingerprintOf({ kind: "socket", message: "close 1006", detail: { code: 1006, tries: 2, ms: 900 } }),
      fingerprintOf({ kind: "socket", message: "close 4001", detail: { code: 1006, tries: 5, ms: 12 } }),
    ];

    // Assert
    expect(new Set(prints).size).toBe(1);
  });

  it("種類、文、上のファイル、種類ごとの小さな値が違えば違う", () => {
    // Act
    const prints = [
      fingerprintOf(base),
      fingerprintOf({ ...base, kind: "unhandledrejection" }),
      fingerprintOf({ ...base, message: "y is undefined" }),
      fingerprintOf({ ...base, message: "x is undefined".split("").toReversed().join("") }),
      fingerprintOf({ ...base, stack: STACK.replace("Room-", "Lobby-") }),
      fingerprintOf({ ...base, stack: undefined }),
      fingerprintOf({ ...base, detail: { effect: "coin-rain" } }),
      fingerprintOf({ ...base, detail: { effect: "coin-rain", stage: "play" } }),
      fingerprintOf({ ...base, detail: { phase: "uncaught" } }),
      fingerprintOf({ ...base, detail: { tag: "script" } }),
      fingerprintOf({ ...base, detail: { code: 1006 } }),
      fingerprintOf({ ...base, detail: { recovered: true } }),
    ];

    // Assert
    expect(new Set(prints).size).toBe(prints.length);
  });
});

describe("routeOf", () => {
  it.for([
    { path: "/", route: "/" },
    { path: "/new", route: "/new" },
    { path: "/room/1234", route: "/room/:code" },
    { path: "/room/1234/", route: "/room/:code" },
    { path: "/room/12345", route: "/other" },
    { path: "/room/abcd", route: "/other" },
    { path: "/room/1234/x", route: "/other" },
    { path: "/rooms/1234", route: "/other" },
    { path: "/x/room/1234", route: "/other" },
    { path: "/new/", route: "/other" },
    { path: "/admin", route: "/other" },
    { path: "", route: "/other" },
  ])("「$path」は $route（部屋番号は残さない）", ({ path, route }) => {
    // Act
    const result = routeOf(path);

    // Assert
    expect(result).toBe(route);
  });
});

describe("ClientReportsSchema", () => {
  const report = { kind: "react", message: "boom", path: "/room/1234" };
  const accepts = (value: unknown) => v.is(ClientReportsSchema, { reports: [value] });

  it.for([
    { build: "0a1b2c3d4e5f", count: 3, detail: { phase: "uncaught" } },
    { count: 999 },
    { kind: "socket", detail: { code: 1006, tries: 0, ms: 0, recovered: true } },
    { kind: "resource", detail: { tag: "script" } },
    { kind: "chunk" },
    { kind: "protocol" },
    { kind: "effect", detail: { effect: "coin-rain", stage: "context" } },
  ])("ビルドの ID、回数、決まった小さな値は受ける: %j", (extra) => {
    // Act
    const ok = accepts({ ...report, ...extra });

    // Assert
    expect(ok).toBe(true);
  });

  it.for([
    { kind: "other" },
    { nickname: "x" },
    { detail: { nickname: "x" } },
    { detail: { phase: "later" } },
    { detail: { tag: "iframe" } },
    { detail: { ms: -1 } },
    { detail: { tries: -1 } },
    { build: "a b" },
    { build: "a".repeat(41) },
    { count: 0 },
    { count: 1000 },
    { count: 1.5 },
  ])("知らない種類と項目、範囲の外の値は断る: %j", (extra) => {
    // Act
    const ok = accepts({ ...report, ...extra });

    // Assert
    expect(ok).toBe(false);
  });

  it.for([
    { size: CLIENT_BATCH_MAX, ok: true },
    { size: CLIENT_BATCH_MAX + 1, ok: false },
  ])("1 回に $size 件: $ok", ({ size, ok }) => {
    // Act
    const result = v.is(ClientReportsSchema, { reports: Array.from({ length: size }, () => report) });

    // Assert
    expect(result).toBe(ok);
  });
});
