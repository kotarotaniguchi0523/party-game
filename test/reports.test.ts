/**
 * 画面からのエラーの知らせの受け口（src/server/reports.server.ts の receiveReports、`POST /reports`）。
 * 偽物はログの出口（captureConsole）と、Workers の連打対策のバインディング（FakeRateLimiter）だけ。
 */
import { describe, expect, it } from "vite-plus/test";
import { receiveReports, REPORT_MAX_BYTES } from "../src/server/reports.server";
import { captureConsole, FakeRateLimiter } from "./fakes";

const ORIGIN = "https://party.example";
const TOKEN = "0b6c1f3e-2a4d-4e8f-9a1b-3c5d7e9f1a2b";

/** Worker の env のうち、知らせの受け口が読むものだけ。連打対策は `allowance` 件まで通す。 */
function envWith({ allowance = 100, down = false, level = "info" } = {}): Env {
  return {
    LOG_LEVEL: level,
    ENVIRONMENT: "production",
    CF_VERSION_METADATA: { id: "v-1", tag: "", timestamp: "" },
    REPORT_RATE_LIMITER: new FakeRateLimiter({ allowance, down }),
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
const report = {
  kind: "error",
  message: "Cannot read properties of undefined (reading 'teams')",
  stack:
    "TypeError: Cannot read properties of undefined\n    at Board (https://party.example/assets/Room-abc.js:1:234)",
  path: "/room/0421",
};

/** 受けて、応答の状態と、書いた行を返す。 */
async function receive(request: Request, env = envWith()) {
  let response: Response | undefined;
  const lines = await captureConsole(async () => {
    response = await receiveReports(request, env);
  });
  return { status: response!.status, lines };
}

describe("画面からのエラーの知らせ（/reports）: 端末の知らせ", () => {
  it("1 件を warn の client error で 1 行に書き、リクエスト ID、部屋番号、版を付ける", async () => {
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
          path: "/room/0421",
          room: "0421",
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

  it.for(["error", "unhandledrejection", "route", "socket", "effect"])("種類 %s の知らせを書く", async (kind) => {
    // Act
    const { status, lines } = await receive(post(clientBody([{ ...report, kind }])));

    // Assert
    expect(status).toBe(204);
    expect(lines[0]!.entry).toMatchObject({ kind });
  });

  it.for(["load", "play", "finish"])("演出の失敗は、名前とどこで失敗したか（%s）を書く", async (stage) => {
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
    ["知らせが 6 件ある", clientBody(Array.from({ length: 6 }, () => report))],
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
  it("接続元の IP ごとに、知らせ 1 件ずつ数え、超えた分は書かずに 429", async () => {
    // Arrange
    const env = envWith({ allowance: 2 });
    await receive(post(clientBody([report])), env);

    // Act
    const { status, lines } = await receive(post(clientBody([report, report])), env);

    // Assert
    expect(status).toBe(429);
    expect(lines).toHaveLength(1);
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

  it("連打対策のバインディングが落ちているときは、書かずに 429（知らせでログの枠を使い切らない）", async () => {
    // Act
    const { status, lines } = await receive(post(clientBody([report])), envWith({ down: true }));

    // Assert
    expect(status).toBe(429);
    expect(lines).toEqual([]);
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

  it("落ちた画面（crash）は warn の browser report で、決まった項目だけを書く", async () => {
    // Act
    const { status, lines } = await receive(browser([crash]));

    // Assert
    expect(status).toBe(204);
    expect(lines).toEqual([
      {
        level: "warn",
        entry: expect.objectContaining({
          message: "browser report",
          source: "client",
          kind: "browser",
          type: "crash",
          path: "/room/0421",
          room: "0421",
          body: { reason: "oom", is_top_level: true, visibility_state: "visible" },
        }),
      },
    ]);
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
