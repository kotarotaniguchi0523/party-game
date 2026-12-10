/**
 * 画面からのエラーの知らせの受け口（src/server/reports.server.ts の receiveReports、`POST /reports`）。
 * 偽物はログの出口（captureConsole）と、Workers のバインディング（連打対策の FakeRateLimiter、Analytics Engine の
 * FakeAnalyticsEngine）だけ。
 */
import { describe, expect, it } from "vite-plus/test";
import { receiveReports, REPORT_MAX_BYTES } from "../src/server/reports.server";
import {
  BUILD_MAX,
  CLIENT_BATCH_MAX,
  COUNT_MAX,
  fingerprintOf,
  MESSAGE_MAX,
  REPORT_KINDS,
  reportPath,
  STACK_MAX,
} from "../src/shared/report";
import type { ClientReport } from "../src/shared/report";
import { captureConsole, FakeAnalyticsEngine, FakeRateLimiter } from "./fakes";

const ORIGIN = "https://party.example";
const TOKEN = "0b6c1f3e-2a4d-4e8f-9a1b-3c5d7e9f1a2b";

/**
 * Worker の env のうち、知らせの受け口が読むものだけ。IP ごとの連打対策は `allowance` 件まで、指紋ごとの中身の間引きは
 * `detail` 件まで通す。`down` と `detailDown` と `telemetryDown` は、それぞれのバインディングの障害。
 */
function envWith({
  allowance = 100,
  detail = 100,
  down = false,
  detailDown = false,
  telemetryDown = false,
  level = "info",
  tag = "",
} = {}): Env {
  return {
    LOG_LEVEL: level,
    ENVIRONMENT: "production",
    CF_VERSION_METADATA: { id: "v-1", tag, timestamp: "" },
    REPORT_RATE_LIMITER: new FakeRateLimiter({ allowance, down }),
    REPORT_DETAIL_LIMITER: new FakeRateLimiter({ allowance: detail, down: detailDown }),
    TELEMETRY: new FakeAnalyticsEngine({ down: telemetryDown }),
  } as unknown as Env;
}

/** `/reports` への POST。Content-Length は本文から付ける。 */
function post(
  body: string,
  {
    type = "application/json",
    origin = ORIGIN,
    ip = "203.0.113.1",
  }: { type?: string; origin?: string | null; ip?: string } = {},
) {
  const headers: Record<string, string> = {
    "content-type": type,
    "content-length": String(new TextEncoder().encode(body).length),
    "cf-connecting-ip": ip,
    "cf-ray": "ray-1",
    "user-agent": "Mozilla/5.0 (iPhone) Safari/604.1",
  };
  if (origin !== null) headers.origin = origin;
  return new Request(`${ORIGIN}/reports`, { method: "POST", headers, body });
}

const clientBody = (reports: unknown[]) => JSON.stringify({ reports });
const report: ClientReport = {
  kind: "error",
  message: "Cannot read properties of undefined (reading 'teams')",
  stack:
    "TypeError: Cannot read properties of undefined\n    at Board (https://party.example/assets/Room-abc.js:1:234)",
  path: reportPath("/room/0421"),
};

/** Analytics Engine の点の列の名前（src/server/telemetry.server.ts の表。SQL で読むときの決まり）。 */
const BLOB_NAMES = [
  "event",
  "kind",
  "sub",
  "route",
  "build",
  "version",
  "versionTag",
  "browser",
  "os",
  "severity",
  "message",
  "file",
  "environment",
] as const;
const DOUBLE_NAMES = ["count", "code", "tries", "ms", "recovered"] as const;

/** 点を、列の名前で読める形にする。 */
function named(point: AnalyticsEngineDataPoint): Record<string, unknown> {
  return {
    index: point.indexes?.[0],
    ...Object.fromEntries(BLOB_NAMES.map((name, i) => [name, point.blobs?.[i]])),
    ...Object.fromEntries(DOUBLE_NAMES.map((name, i) => [name, point.doubles?.[i]])),
  };
}

/** 受けて、応答の状態と、書いた行と、このリクエストで書いた Analytics Engine の点を返す。 */
async function receive(request: Request, env = envWith()) {
  const telemetry = env.TELEMETRY instanceof FakeAnalyticsEngine ? env.TELEMETRY.points : [];
  const before = telemetry.length;
  let response: Response | undefined;
  const lines = await captureConsole(async () => {
    response = await receiveReports(request, env);
  });
  return { status: response!.status, lines, points: telemetry.slice(before) };
}

/** 知らせの重さごとの、Workers Logs の重さ。fatal だけが error。 */
const LOG_LEVEL_OF: Readonly<Record<string, string>> = { fatal: "error", error: "warn", warn: "warn", info: "info" };

/** 書いた行の見出し。 */
const messagesOf = (lines: { entry: unknown }[]) => lines.map(({ entry }) => (entry as { message: string }).message);

describe("画面からのエラーの知らせ（/reports）: 端末の知らせ", () => {
  it("1 件を warn の client error で 1 行に書き、リクエスト ID、部屋番号、版、重さ、指紋、数えるときのパスを付ける", async () => {
    // Act
    const { status, lines } = await receive(post(clientBody([report])));

    // Assert
    expect(status).toBe(204);
    expect(lines).toEqual([
      {
        level: "warn",
        entry: {
          level: "warn",
          message: "client error",
          requestId: "ray-1",
          environment: "production",
          version: "v-1",
          source: "client",
          kind: "error",
          severity: "error",
          fingerprint: fingerprintOf(report),
          path: "/room/0421",
          route: "/room/:code",
          room: "0421",
          build: undefined,
          count: undefined,
          error: { message: report.message, stack: report.stack },
          detail: undefined,
          userAgent: "Mozilla/5.0 (iPhone) Safari/604.1",
        },
      },
    ]);
  });

  it("まとめて送られた知らせは 1 件ずつ書き、決まった形の小さな値はそのまま書く", async () => {
    // Arrange
    const socket = { kind: "socket", message: "socket closed (1011)", path: "/", detail: { code: 1011 } };

    // Act
    const { status, lines } = await receive(post(clientBody([report, socket])));

    // Assert
    expect(status).toBe(204);
    expect(lines.map(({ entry }) => entry)).toMatchObject([
      { kind: "error", room: "0421" },
      { kind: "socket", path: "/", room: undefined, detail: { code: 1011 } },
    ]);
  });

  it("文とスタックに URL のクエリや参加証の形の文字があれば、消してから書く", async () => {
    // Arrange
    const leaky = {
      ...report,
      message: `WebSocket failed: wss://party.example/parties/room/0421?memberId=m1&token=${TOKEN}`,
      stack: `Error\n    at f (https://party.example/x.js?token=${TOKEN}:1:2) ${TOKEN}`,
    };

    // Act
    const { lines } = await receive(post(clientBody([leaky])));

    // Assert
    expect(JSON.stringify(lines)).not.toContain(TOKEN);
    expect(lines[0]!.entry).toMatchObject({
      error: {
        message: "WebSocket failed: wss://party.example/parties/room/0421",
        stack: "Error\n    at f (https://party.example/x.js) [id]",
      },
    });
  });

  it.for(REPORT_KINDS)("種類 %s の知らせを書く", async (kind) => {
    // Act
    const { status, lines } = await receive(post(clientBody([{ ...report, kind }])));

    // Assert
    expect(status).toBe(204);
    expect(lines[0]!.entry).toMatchObject({ kind });
  });

  it.for(["load", "play", "finish", "context"])("演出の失敗は、名前とどこで失敗したか（%s）を書く", async (stage) => {
    // Arrange
    const effect = {
      kind: "effect",
      message: "WebGL context lost",
      path: "/room/0421",
      detail: { effect: "winner", stage },
    };

    // Act
    const { status, lines } = await receive(post(clientBody([effect])));

    // Assert
    expect(status).toBe(204);
    expect(lines[0]!.entry).toMatchObject({ detail: { effect: "winner", stage } });
  });

  it("部屋番号は /room/1234 の形のパスからだけ取る", async () => {
    // Arrange
    const paths = ["/room/0421/", "/x/room/0421", "/room/04210", "/room/042"];

    // Act
    const { lines } = await receive(post(clientBody(paths.map((path) => ({ ...report, path })))));

    // Assert
    expect(lines.map(({ entry }) => (entry as { room?: string }).room)).toEqual([
      "0421",
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("端末の名前（User-Agent）は 256 文字に切り、なければ空にする", async () => {
    // Arrange
    const long = post(clientBody([report]));
    long.headers.set("user-agent", "u".repeat(300));
    const none = post(clientBody([report]));
    none.headers.delete("user-agent");

    // Act
    const [cut, empty] = [await receive(long), await receive(none)];

    // Assert
    expect((cut.lines[0]!.entry as { userAgent: string }).userAgent).toBe("u".repeat(256));
    expect(empty.lines[0]!.entry).toMatchObject({ userAgent: "" });
  });

  it.for([
    ["種類が決まったものでない", { ...report, kind: "debug" }],
    ["文が長すぎる", { ...report, message: "x".repeat(301) }],
    ["スタックが長すぎる", { ...report, stack: "x".repeat(4097) }],
    ["パスにクエリが付いている", { ...report, path: "/room/0421?perf=1" }],
    ["パスが / で始まらない", { ...report, path: "room/0421" }],
    ["パスにハッシュが付いている", { ...report, path: "/room/0421#name" }],
    ["演出のどこで失敗したかが決まったものでない", { ...report, detail: { stage: "boot" } }],
    ["決まっていない項目がある", { ...report, nickname: "たろう" }],
    ["決まっていない小さな値がある", { ...report, detail: { pass: TOKEN } }],
  ])("形が合わない知らせ（%s）は 400 で断り、中身を書かない", async ([, bad]) => {
    // Act
    const { status, lines } = await receive(post(clientBody([bad])));

    // Assert
    expect(status).toBe(400);
    expect(lines).toEqual([]);
  });

  it.for([
    ["JSON でない", "{"],
    ["知らせがない", clientBody([])],
    [`知らせが ${CLIENT_BATCH_MAX + 1} 件ある`, clientBody(Array.from({ length: CLIENT_BATCH_MAX + 1 }, () => report))],
  ] as const)("本文が読めない（%s）ときは 400 で断る", async ([, body]) => {
    // Act
    const { status, lines } = await receive(post(body));

    // Assert
    expect(status).toBe(400);
    expect(lines).toEqual([]);
  });

  it("受けた知らせには、断った行を書かない（debug でも）", async () => {
    // Act
    const { lines } = await receive(post(clientBody([report])), envWith({ level: "debug" }));

    // Assert
    expect(lines.map(({ entry }) => (entry as { message: string }).message)).toEqual(["client error"]);
  });

  it("断った知らせは debug（検証だけ）でだけ、状態の番号を書く", async () => {
    // Act
    const { lines } = await receive(post(clientBody([{ ...report, kind: "debug" }])), envWith({ level: "debug" }));

    // Assert
    expect(lines).toEqual([
      {
        level: "log",
        entry: expect.objectContaining({ level: "debug", message: "client report rejected", status: 400 }),
      },
    ]);
    expect(JSON.stringify(lines)).not.toContain(report.message);
  });
});

describe("画面からのエラーの知らせ（/reports）: 中身を読む前に断る", () => {
  it.for([
    ["別のオリジン", "https://evil.example", 403],
    ["Origin がない", null, 403],
  ] as const)("%s からの知らせは %i で断る", async ([, origin, expected]) => {
    // Act
    const { status, lines } = await receive(post(clientBody([report]), { origin }));

    // Assert
    expect(status).toBe(expected);
    expect(lines).toEqual([]);
  });

  it("POST でなければ 405", async () => {
    // Act
    const { status } = await receive(new Request(`${ORIGIN}/reports`, { headers: { origin: ORIGIN } }));

    // Assert
    expect(status).toBe(405);
  });

  it.for([
    ["大きすぎる", String(REPORT_MAX_BYTES + 1), 413],
    ["上限ちょうど（本文は短いので読めない）", String(REPORT_MAX_BYTES), 400],
  ] as const)("Content-Length が%s", async ([, length, expected]) => {
    // Arrange
    const request = new Request(`${ORIGIN}/reports`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json", "content-length": length },
      body: "{}",
    });

    // Act
    const { status } = await receive(request);

    // Assert
    expect(status).toBe(expected);
  });

  it("Content-Length のない（長さのわからない）本文は 413", async () => {
    // Arrange
    const request = new Request(`${ORIGIN}/reports`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      body: "{}",
    });

    // Act
    const { status } = await receive(request);

    // Assert
    expect(status).toBe(413);
  });

  it.for(["text/plain", "application/x-www-form-urlencoded"])("知らない種類の本文（%s）は 415", async (type) => {
    // Act
    const { status } = await receive(post(clientBody([report]), { type }));

    // Assert
    expect(status).toBe(415);
  });

  it("本文の種類は大文字と小文字、charset、空白を気にせず読む", async () => {
    // Act
    const { status } = await receive(post(clientBody([report]), { type: "Application/JSON ; charset=UTF-8" }));

    // Assert
    expect(status).toBe(204);
  });

  it("応答には見出しとリクエスト ID を付ける", async () => {
    // Act
    const response = await receiveReports(post(clientBody([report])), envWith({ level: "error" }));

    // Assert
    expect(response.headers.get("x-request-id")).toBe("ray-1");
    expect(response.headers.get("reporting-endpoints")).toBe('default="/reports"');
  });
});

describe("画面からのエラーの知らせ（/reports）: 連打対策", () => {
  it("接続元の IP ごとに、知らせ 1 件ずつ数え、超えた分は書きも数えもせずに 429", async () => {
    // Arrange
    const env = envWith({ allowance: 2 });
    await receive(post(clientBody([report])), env);

    // Act
    const { status, lines, points } = await receive(post(clientBody([report, report])), env);

    // Assert
    expect(status).toBe(429);
    expect(lines).toHaveLength(1);
    expect(points).toHaveLength(1);
  });

  it("ほかの IP からの知らせは、別に数える", async () => {
    // Arrange
    const env = envWith({ allowance: 1 });
    await receive(post(clientBody([report]), { ip: "203.0.113.1" }), env);

    // Act
    const { status, lines } = await receive(post(clientBody([report]), { ip: "203.0.113.2" }), env);

    // Assert
    expect(status).toBe(204);
    expect(lines).toHaveLength(1);
  });

  it("接続元の IP がわからない知らせは、まとめて 1 つの IP として数える", async () => {
    // Arrange
    const env = envWith({ allowance: 1 });
    const anonymous = () => {
      const request = post(clientBody([report]));
      request.headers.delete("cf-connecting-ip");
      return request;
    };
    await receive(anonymous(), env);

    // Act
    const { status } = await receive(anonymous(), env);

    // Assert
    expect(status).toBe(429);
  });

  it("連打対策のバインディングが落ちているときは、書きも数えもせずに 429（知らせでログの枠を使い切らない）", async () => {
    // Act
    const { status, lines, points } = await receive(post(clientBody([report])), envWith({ down: true }));

    // Assert
    expect(status).toBe(429);
    expect(lines).toEqual([]);
    expect(points).toEqual([]);
  });
});

describe("画面からのエラーの知らせ（/reports）: 中身の間引き（指紋ごと）", () => {
  it("同じ指紋の知らせは、中身の行を間引いて書き、点は全部書く（204）", async () => {
    // Arrange
    const env = envWith({ detail: 3 });
    await receive(post(clientBody([report, report])), env);

    // Act
    const { status, lines, points } = await receive(post(clientBody([report, report, report])), env);

    // Assert
    expect(status).toBe(204);
    expect(lines).toHaveLength(1);
    expect(points).toHaveLength(3);
  });

  it("ほかの IP から来ても、同じ指紋なら同じ枠で間引く（100 台が同じエラーを出しても数行）", async () => {
    // Arrange
    const env = envWith({ detail: 1 });
    await receive(post(clientBody([report]), { ip: "203.0.113.1" }), env);

    // Act
    const { lines, points } = await receive(post(clientBody([report]), { ip: "203.0.113.2" }), env);

    // Assert
    expect(lines).toEqual([]);
    expect(points).toHaveLength(1);
  });

  it("指紋が違う知らせは、別に数える", async () => {
    // Arrange
    const env = envWith({ detail: 1 });
    const other = { ...report, message: "Failed to fetch" };

    // Act
    const { lines } = await receive(post(clientBody([report, report, other])), env);

    // Assert
    expect(lines.map(({ entry }) => (entry as { error: { message: string } }).error.message)).toEqual([
      report.message,
      other.message,
    ]);
  });

  it("文の数とクエリだけが違う知らせは、同じ指紋として間引く", async () => {
    // Arrange
    const env = envWith({ detail: 1 });
    const first = { ...report, message: "socket closed (1006) wss://party.example/parties/room/0421?token=a" };
    const second = { ...report, message: "socket closed (1011) wss://party.example/parties/room/0777?token=b" };

    // Act
    const { lines, points } = await receive(post(clientBody([first, second])), env);

    // Assert
    expect(lines).toHaveLength(1);
    expect(points.map((point) => point.indexes?.[0])).toEqual([fingerprintOf(first), fingerprintOf(first)]);
  });

  it("ブラウザの知らせは、種類ごとに間引く", async () => {
    // Arrange
    const env = envWith({ detail: 1 });
    const deprecation = { type: "deprecation", url: `${ORIGIN}/`, body: { id: "A" } };
    const intervention = { type: "intervention", url: `${ORIGIN}/`, body: { id: "B" } };

    // Act
    const { lines, points } = await receive(
      post(JSON.stringify([deprecation, { ...deprecation, body: { id: "C" } }, intervention]), {
        type: "application/reports+json",
      }),
      env,
    );

    // Assert
    expect(lines.map(({ entry }) => (entry as { type: string }).type)).toEqual(["deprecation", "intervention"]);
    expect(points).toHaveLength(3);
  });

  it("間引きのバインディングが落ちているときは、中身は書かずに点だけ書く（204）", async () => {
    // Act
    const { status, lines, points } = await receive(post(clientBody([report])), envWith({ detailDown: true }));

    // Assert
    expect(status).toBe(204);
    expect(lines).toEqual([]);
    expect(points).toHaveLength(1);
  });
});

describe("画面からのエラーの知らせ（/reports）: 重さ", () => {
  it.for([
    { name: "経路のエラー画面", report: { kind: "route" }, severity: "fatal" },
    { name: "遅れて読み込む JS の失敗", report: { kind: "chunk" }, severity: "fatal" },
    {
      name: "React が受け止めなかった例外",
      report: { kind: "react", detail: { phase: "uncaught" } },
      severity: "fatal",
    },
    { name: "script の読み込みの失敗", report: { kind: "resource", detail: { tag: "script" } }, severity: "fatal" },
    { name: "window のエラー", report: { kind: "error" }, severity: "error" },
    { name: "捕まえていない Promise の失敗", report: { kind: "unhandledrejection" }, severity: "error" },
    { name: "React が受け止めた例外", report: { kind: "react", detail: { phase: "caught" } }, severity: "error" },
    { name: "React の口のわからない例外", report: { kind: "react" }, severity: "error" },
    { name: "決まった形に合わないメッセージ", report: { kind: "protocol" }, severity: "error" },
    { name: "React がやり直せた例外", report: { kind: "react", detail: { phase: "recoverable" } }, severity: "warn" },
    { name: "CSS の読み込みの失敗", report: { kind: "resource", detail: { tag: "link" } }, severity: "warn" },
    { name: "絵の読み込みの失敗", report: { kind: "resource", detail: { tag: "img" } }, severity: "warn" },
    { name: "要素の種類のわからない読み込みの失敗", report: { kind: "resource" }, severity: "warn" },
    { name: "演出の失敗", report: { kind: "effect", detail: { effect: "winner", stage: "play" } }, severity: "warn" },
    { name: "WebSocket の切断", report: { kind: "socket", detail: { code: 1006 } }, severity: "warn" },
    { name: "つなぎ直せなかった切断", report: { kind: "socket", detail: { recovered: false } }, severity: "warn" },
    { name: "つなぎ直せた切断", report: { kind: "socket", detail: { recovered: true } }, severity: "info" },
  ])("$name は $severity", async ({ report: variant, severity }) => {
    // Act
    const { lines, points } = await receive(post(clientBody([{ ...report, ...variant }])));

    // Assert
    expect(lines[0]!.entry).toMatchObject({
      level: LOG_LEVEL_OF[severity],
      severity,
      message: severity === "fatal" ? `client fatal: ${variant.kind}` : "client error",
    });
    expect(named(points[0]!)).toMatchObject({ severity });
  });

  it("fatal だけを error で書き、見出しを種類ごとに決まった形にして、例外を知らせの名前、文、スタックで付ける（Issues にまとめさせる）", async () => {
    // Arrange
    const fatal = { ...report, kind: "route", message: `boom ${TOKEN}` };

    // Act
    const { lines } = await receive(post(clientBody([fatal])));

    // Assert
    expect(lines).toEqual([
      {
        level: "error",
        entry: expect.objectContaining({
          level: "error",
          message: "client fatal: route",
          kind: "route",
          error: { name: "route", message: "boom [id]", stack: report.stack },
        }),
      },
    ]);
  });

  it("スタックのない fatal の例外には、サーバーのスタックを混ぜない", async () => {
    // Arrange
    const fatal = { kind: "chunk", message: "Failed to fetch dynamically imported module", path: "/" };

    // Act
    const { lines } = await receive(post(clientBody([fatal])));

    // Assert
    expect(lines[0]!.entry).toMatchObject({
      message: "client fatal: chunk",
      error: { name: "chunk", message: fatal.message, stack: undefined },
    });
  });

  it.for([
    ["crash", "fatal", "browser fatal: crash"],
    ["csp-violation", "warn", "browser report"],
    ["coep", "warn", "browser report"],
    ["coop", "warn", "browser report"],
    ["integrity-violation", "warn", "browser report"],
    ["network-error", "warn", "browser report"],
    ["permissions-policy-violation", "warn", "browser report"],
    ["document-policy-violation", "warn", "browser report"],
    ["deprecation", "info", "browser report"],
    ["intervention", "info", "browser report"],
  ] as const)("ブラウザの知らせ %s は %s で、見出しは %s", async ([type, severity, message]) => {
    // Act
    const { lines, points } = await receive(
      post(JSON.stringify([{ type, url: `${ORIGIN}/`, body: null }]), { type: "application/reports+json" }),
    );

    // Assert
    expect(lines[0]!.entry).toMatchObject({ level: LOG_LEVEL_OF[severity], severity, message });
    expect(named(points[0]!)).toMatchObject({ severity });
  });
});

describe("画面からのエラーの知らせ（/reports）: Analytics Engine の点", () => {
  it("端末の知らせ 1 件を 1 点で、決まった列の並びで書く", async () => {
    // Act
    const { points } = await receive(post(clientBody([report])));

    // Assert
    expect(points).toEqual([
      {
        indexes: [fingerprintOf(report)],
        blobs: [
          "client",
          "error",
          "",
          "/room/:code",
          "",
          "v-1",
          "",
          "safari",
          "ios",
          "error",
          "Cannot read properties of undefined (reading 'teams')",
          "/assets/Room-abc.js",
          "production",
        ],
        doubles: [1, 0, 0, 0, 0],
      },
    ]);
  });

  it("回数、close の番号、試した回数、時間、つなぎ直せたか、ビルド、版のタグを書く", async () => {
    // Arrange
    const socket = {
      kind: "socket",
      message: "socket closed",
      path: "/room/0421",
      build: "2026.12.07-abc",
      count: 4,
      detail: { code: 1006, tries: 3, ms: 1500, recovered: true },
    };

    // Act
    const { points } = await receive(post(clientBody([socket])), envWith({ tag: "release-7" }));

    // Assert
    expect(named(points[0]!)).toMatchObject({
      kind: "socket",
      build: "2026.12.07-abc",
      versionTag: "release-7",
      severity: "info",
      file: "",
      count: 4,
      code: 1006,
      tries: 3,
      ms: 1500,
      recovered: 1,
    });
  });

  it("中身の行にも、回数とビルドを書く", async () => {
    // Act
    const { lines } = await receive(post(clientBody([{ ...report, build: "b-1", count: 2 }])));

    // Assert
    expect(lines[0]!.entry).toMatchObject({ build: "b-1", count: 2 });
  });

  it.for([
    [{ effect: "winner", stage: "load" }, "winner/load"],
    [{ effect: "coins", stage: "context" }, "coins/context"],
    [{ phase: "caught" }, "caught"],
    [{ tag: "img" }, "img"],
    [{ code: 1011, tries: 2 }, ""],
  ] as const)("種類ごとの小さな値 %o を、sub に %s と書く", async ([detail, sub]) => {
    // Act
    const { points } = await receive(post(clientBody([{ ...report, detail }])));

    // Assert
    expect(named(points[0]!)).toMatchObject({ sub });
  });

  it.for([
    ["/room/0421", "/room/:code"],
    ["/room/0421/", "/room/:code"],
    ["/", "/"],
    ["/new", "/new"],
    ["/room/0421/x", "/other"],
    ["/admin", "/other"],
  ] as const)("パス %s は %s として数え、部屋番号は書かない", async ([path, route]) => {
    // Act
    const { points } = await receive(post(clientBody([{ ...report, path, message: "room 0421 is gone" }])));

    // Assert
    expect(named(points[0]!)).toMatchObject({ route, message: "room N is gone" });
    expect(JSON.stringify(points)).not.toContain("0421");
  });

  it("文は数と参加証をならし、120 文字に切って書く", async () => {
    // Arrange
    const long = { ...report, message: `token=${TOKEN} ${"x".repeat(200)}` };

    // Act
    const { points } = await receive(post(clientBody([long])));

    // Assert
    expect(named(points[0]!)).toMatchObject({ message: `token=[redacted] ${"x".repeat(103)}` });
    expect(JSON.stringify(points)).not.toContain(TOKEN);
  });

  it("スタックのいちばん上のファイルは、ビルドのハッシュとクエリを落として書く", async () => {
    // Arrange
    const hashed = {
      ...report,
      stack: `Error\n    at a (${ORIGIN}/assets/index-AbC12345.js?v=1:1:2)\n    at b (${ORIGIN}/assets/Room-Zz98xx76.js:3:4)`,
    };

    // Act
    const { points } = await receive(post(clientBody([hashed])));

    // Assert
    expect(named(points[0]!)).toMatchObject({ file: "/assets/index.js" });
  });

  it.for([
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
      "safari",
      "ios",
    ],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
      "chrome",
      "ios",
    ],
    [
      "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15",
      "firefox",
      "ios",
    ],
    [
      "Mozilla/5.0 (iPod touch; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/131.0 Mobile/15E148 Safari/605.1.15",
      "edge",
      "ios",
    ],
    [
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
      "chrome",
      "android",
    ],
    [
      "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36",
      "samsung",
      "android",
    ],
    [
      "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.0.0",
      "edge",
      "android",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      "edge",
      "windows",
    ],
    [
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/70.0 Safari/537.36 Edge/18.19041",
      "edge",
      "windows",
    ],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0", "firefox", "windows"],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
      "safari",
      "macos",
    ],
    [
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      "chrome",
      "linux",
    ],
    ["Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko)", "other", "other"],
    ["curl/8.5.0", "other", "other"],
  ] as const)(
    "端末の名前 %s は、ブラウザ %s、OS %s として書き、名前そのものは書かない",
    async ([agent, browser, os]) => {
      // Arrange
      const request = post(clientBody([report]));
      request.headers.set("user-agent", agent);

      // Act
      const { points } = await receive(request);

      // Assert
      expect(named(points[0]!)).toMatchObject({ browser, os });
      expect(JSON.stringify(points)).not.toContain(agent.slice(0, 20));
    },
  );

  it("端末の名前がなければ、ブラウザも OS も other", async () => {
    // Arrange
    const request = post(clientBody([report]));
    request.headers.delete("user-agent");

    // Act
    const { points } = await receive(request);

    // Assert
    expect(named(points[0]!)).toMatchObject({ browser: "other", os: "other" });
  });

  it("ブラウザの知らせは、種類を指紋にし、body の理由やファイルから書く", async () => {
    // Arrange
    const reports = [
      { type: "crash", url: `${ORIGIN}/room/0421?perf=1`, body: { reason: "oom" } },
      {
        type: "deprecation",
        url: `${ORIGIN}/new`,
        body: {
          id: "PrefixedStorageInfo",
          message: "'window.webkitStorageInfo' is deprecated in 2026.",
          sourceFile: `${ORIGIN}/assets/index-AbC12345.js?v=1`,
        },
      },
      { type: "csp-violation", url: `${ORIGIN}/`, body: { effectiveDirective: "img-src", blockedURL: "x" } },
      { type: "permissions-policy-violation", url: `${ORIGIN}/`, body: { featureId: "camera" } },
      { type: "network-error", url: "not a url", body: { type: "tcp.timed_out", status_code: 0 } },
      { type: "intervention", url: `${ORIGIN}/`, body: { id: 3, message: 7 } },
    ];

    // Act
    const { points } = await receive(post(JSON.stringify(reports), { type: "application/reports+json" }));

    // Assert
    expect(points[0]).toEqual({
      indexes: ["browser:crash"],
      blobs: ["browser", "crash", "oom", "/room/:code", "", "v-1", "", "safari", "ios", "fatal", "", "", "production"],
      doubles: [1, 0, 0, 0, 0],
    });
    expect(points.slice(1).map((point) => named(point))).toMatchObject([
      {
        index: "browser:deprecation",
        sub: "PrefixedStorageInfo",
        route: "/new",
        message: "'window.webkitStorageInfo' is deprecated in N.",
        file: "/assets/index.js",
      },
      { index: "browser:csp-violation", sub: "img-src", route: "/" },
      { index: "browser:permissions-policy-violation", sub: "camera" },
      { index: "browser:network-error", sub: "tcp.timed_out", route: "/other" },
      { index: "browser:intervention", sub: "", message: "", file: "" },
    ]);
  });

  it("ブラウザの知らせの sub は 40 文字に切る", async () => {
    // Act
    const { points } = await receive(
      post(JSON.stringify([{ type: "crash", url: `${ORIGIN}/`, body: { reason: "r".repeat(100) } }]), {
        type: "application/reports+json",
      }),
    );

    // Assert
    expect(named(points[0]!)).toMatchObject({ sub: "r".repeat(40) });
  });

  it.for([
    ["落ちている", envWith({ telemetryDown: true })],
    ["ない", { ...envWith(), TELEMETRY: undefined } as unknown as Env],
  ] as const)("Analytics Engine のバインディングが%sときも、中身を書いて 204", async ([, env]) => {
    // Act
    const { status, lines } = await receive(post(clientBody([report])), env);

    // Assert
    expect(status).toBe(204);
    expect(messagesOf(lines)).toEqual(["client error"]);
  });
});

describe("画面からのエラーの知らせ（/reports）: 断る順", () => {
  it.for([
    {
      name: "POST でない",
      method: "PUT",
      origin: "https://evil.example",
      length: "999999",
      type: "text/plain",
      status: 405,
    },
    {
      name: "別のオリジン",
      method: "POST",
      origin: "https://evil.example",
      length: "999999",
      type: "text/plain",
      status: 403,
    },
    { name: "大きすぎる", method: "POST", origin: ORIGIN, length: "999999", type: "text/plain", status: 413 },
    { name: "知らない種類の本文", method: "POST", origin: ORIGIN, length: "2", type: "text/plain", status: 415 },
  ])(
    "$name ものは、ほかの理由より先に $status で断り、本文を読まず、数えもしない",
    async ({ method, origin, length, type, status: expected }) => {
      // Arrange
      const env = envWith({ allowance: 0 });
      const request = new Request(`${ORIGIN}/reports`, {
        method,
        headers: { origin, "content-length": length, "content-type": type },
        body: "{}",
      });

      // Act
      const { status, lines, points } = await receive(request, env);

      // Assert
      expect(status).toBe(expected);
      expect(request.bodyUsed).toBe(false);
      expect(lines).toEqual([]);
      expect(points).toEqual([]);
    },
  );

  it("形の合わない本文は、連打対策より先に 400 で断る", async () => {
    // Act
    const { status } = await receive(post("{"), envWith({ allowance: 0 }));

    // Assert
    expect(status).toBe(400);
  });

  it(`いちばん大きい端末の知らせ（${CLIENT_BATCH_MAX} 件、どの項目も上限まで）も、本文の大きさの上限に収まる`, async () => {
    // Arrange
    const largest = {
      kind: "unhandledrejection",
      message: "m".repeat(MESSAGE_MAX),
      stack: "s".repeat(STACK_MAX),
      path: `/${"p".repeat(199)}`,
      build: "b".repeat(BUILD_MAX),
      count: COUNT_MAX,
      detail: {
        code: 4999,
        tries: 999_999,
        ms: 999_999_999,
        recovered: false,
        effect: "e".repeat(40),
        stage: "context",
        phase: "recoverable",
        tag: "other",
      },
    };
    const body = clientBody(Array.from({ length: CLIENT_BATCH_MAX }, () => largest));

    // Act
    const { status } = await receive(post(body));

    // Assert
    expect(new TextEncoder().encode(body).length).toBeLessThanOrEqual(REPORT_MAX_BYTES);
    expect(status).toBe(204);
  });
});

describe("画面からのエラーの知らせ（/reports）: ブラウザの知らせ（Reporting API）", () => {
  /** Chrome が送った本文（落ちた画面と、CSP の知らせ）を写したもの。 */
  const crash = {
    age: 6,
    type: "crash",
    url: `${ORIGIN}/room/0421?perf=1`,
    user_agent: "Mozilla/5.0",
    body: { reason: "oom", is_top_level: true, visibility_state: "visible", crash_report_api: {} },
  };
  const deprecation = {
    age: 1,
    type: "deprecation",
    url: `${ORIGIN}/`,
    body: {
      id: "PrefixedStorageInfo",
      message: "'window.webkitStorageInfo' is deprecated.",
      sourceFile: `${ORIGIN}/assets/index.js?v=1`,
      lineNumber: 3,
      columnNumber: 7,
    },
  };
  const browser = (reports: unknown[]) => post(JSON.stringify(reports), { type: "application/reports+json" });

  it("落ちた画面（crash）は error の browser fatal で、理由を例外の文にし、決まった項目だけを書く", async () => {
    // Act
    const { status, lines } = await receive(browser([crash]));

    // Assert
    expect(status).toBe(204);
    expect(lines).toEqual([
      {
        level: "error",
        entry: expect.objectContaining({
          level: "error",
          message: "browser fatal: crash",
          source: "client",
          kind: "browser",
          type: "crash",
          severity: "fatal",
          fingerprint: "browser:crash",
          path: "/room/0421",
          route: "/room/:code",
          room: "0421",
          body: { reason: "oom", is_top_level: true, visibility_state: "visible" },
          error: { name: "crash", message: "oom", stack: undefined },
        }),
      },
    ]);
  });

  it("理由のない crash は、種類を例外の文にする", async () => {
    // Act
    const { lines } = await receive(browser([{ ...crash, body: { is_top_level: true } }]));

    // Assert
    expect(lines[0]!.entry).toMatchObject({ error: { name: "crash", message: "crash" } });
  });

  it("deprecation は info で書き、ファイルの URL からクエリを消す", async () => {
    // Act
    const { lines } = await receive(browser([deprecation]));

    // Assert
    expect(lines).toEqual([
      {
        level: "log",
        entry: expect.objectContaining({
          level: "info",
          type: "deprecation",
          path: "/",
          body: {
            id: "PrefixedStorageInfo",
            message: "'window.webkitStorageInfo' is deprecated.",
            sourceFile: `${ORIGIN}/assets/index.js`,
            lineNumber: 3,
            columnNumber: 7,
          },
        }),
      },
    ]);
  });

  it("CSP、権限、ネットワークの知らせは、決まった項目だけを書く", async () => {
    // Arrange
    const reports = [
      {
        type: "csp-violation",
        url: `${ORIGIN}/new`,
        body: {
          effectiveDirective: "img-src",
          blockedURL: `wss://party.example/parties/room/0421?memberId=m1&token=${TOKEN}`,
          disposition: "report",
          originalPolicy: "img-src 'self'",
          sample: "secret inline code",
        },
      },
      {
        type: "permissions-policy-violation",
        url: `${ORIGIN}/`,
        body: { featureId: "camera", disposition: "enforce" },
      },
      {
        type: "network-error",
        url: `${ORIGIN}/`,
        body: { type: "tcp.timed_out", phase: "connection", status_code: 0, server_ip: "192.0.2.1" },
      },
    ];

    // Act
    const { lines } = await receive(browser(reports));

    // Assert
    expect(lines.map(({ entry }) => (entry as { body: unknown }).body)).toEqual([
      { effectiveDirective: "img-src", blockedURL: "wss://party.example/parties/room/0421", disposition: "report" },
      { featureId: "camera", disposition: "enforce" },
      { type: "tcp.timed_out", phase: "connection", status_code: 0 },
    ]);
  });

  it("長いパスと文は切って書く", async () => {
    // Arrange
    const long = { ...deprecation, url: `${ORIGIN}/${"p".repeat(300)}`, body: { message: "m".repeat(500) } };

    // Act
    const { lines } = await receive(browser([long]));

    // Assert
    expect(lines[0]!.entry).toMatchObject({ path: `/${"p".repeat(199)}`, body: { message: "m".repeat(300) } });
  });

  it.for(["constructor", "toString", "__proto__"])(
    "オブジェクトの名前と同じ種類（%s）も、知らない種類として捨てる",
    async (type) => {
      // Act
      const { status, lines } = await receive(browser([{ type, url: `${ORIGIN}/`, body: null }]));

      // Assert
      expect(status).toBe(204);
      expect(lines).toEqual([]);
    },
  );

  it("知らない種類の知らせは書かずに捨てる", async () => {
    // Act
    const { status, lines } = await receive(browser([{ type: "test-report", url: `${ORIGIN}/`, body: null }]));

    // Assert
    expect(status).toBe(204);
    expect(lines).toEqual([]);
  });

  it.for([
    ["配列でない", JSON.stringify(crash)],
    ["11 件ある", JSON.stringify(Array.from({ length: 11 }, () => crash))],
    ["type がない", JSON.stringify([{ url: `${ORIGIN}/` }])],
  ] as const)("形が合わない束（%s）は 400 で断る", async ([, body]) => {
    // Act
    const { status, lines } = await receive(post(body, { type: "application/reports+json" }));

    // Assert
    expect(status).toBe(400);
    expect(lines).toEqual([]);
  });

  it("URL として読めないページの知らせは、パスを空にして書く", async () => {
    // Act
    const { lines } = await receive(browser([{ ...crash, url: "not a url" }]));

    // Assert
    expect(lines[0]!.entry).toMatchObject({ path: "", room: undefined });
  });
});
