import { describe, expect, it } from "vite-plus/test";
import { createLogger } from "../src/server/log.server";
import {
  decorate,
  isSameOrigin,
  logResponse,
  SERVER_FN_MAX_BYTES,
  serverFnRejection,
} from "../src/server/common.server";
import { captureConsole, FakeRateLimiter } from "./fakes";

/** Worker の env のうち、サーバー関数の手前の制限が読むバインディングだけを偽物にしたもの。 */
const envWith = (limiter: RateLimit) => ({ API_RATE_LIMITER: limiter }) as unknown as Env;
const post = (headers: Record<string, string>) =>
  new Request("https://example.com/_serverFn/x", { method: "POST", headers });

describe("サーバー関数の手前の制限", () => {
  const log = createLogger("error");

  it.for<{ name: string; headers: Record<string, string>; status: number | undefined }>([
    { name: "小さい", headers: { "content-length": "12" }, status: undefined },
    { name: "16KB ちょうど", headers: { "content-length": String(SERVER_FN_MAX_BYTES) }, status: undefined },
    { name: "16KB を超える", headers: { "content-length": String(SERVER_FN_MAX_BYTES + 1) }, status: 413 },
    { name: "Content-Length がない", headers: {}, status: 413 },
    { name: "Content-Length が数でない", headers: { "content-length": "abc" }, status: 413 },
  ])("POST は Content-Length が 16KB 以下のものだけ通す: $name", async ({ headers, status }) => {
    // Arrange
    const env = envWith(new FakeRateLimiter({ allowance: 1 }));

    // Act
    const rejected = await serverFnRejection(post(headers), env, log);

    // Assert
    expect(rejected).toBe(status);
  });

  it("GET は Content-Length がなくても通す（大きさを見るのは POST だけ）", async () => {
    // Arrange
    const env = envWith(new FakeRateLimiter({ allowance: 1 }));
    const request = new Request("https://example.com/_serverFn/x", { method: "GET" });

    // Act
    const rejected = await serverFnRejection(request, env, log);

    // Assert
    expect(rejected).toBeUndefined();
  });

  it("同じ接続元の IP からの連打は 429", async () => {
    // Arrange
    const env = envWith(new FakeRateLimiter({ allowance: 1 }));
    const request = () => post({ "content-length": "2", "cf-connecting-ip": "203.0.113.1" });
    await serverFnRejection(request(), env, log);

    // Act
    const rejected = await serverFnRejection(request(), env, log);

    // Assert
    expect(rejected).toBe(429);
  });

  it("連打は接続元の IP ごとに数え、ほかの IP からは通す", async () => {
    // Arrange
    const env = envWith(new FakeRateLimiter({ allowance: 1 }));
    await serverFnRejection(post({ "content-length": "2", "cf-connecting-ip": "203.0.113.1" }), env, log);

    // Act
    const rejected = await serverFnRejection(
      post({ "content-length": "2", "cf-connecting-ip": "203.0.113.2" }),
      env,
      log,
    );

    // Assert
    expect(rejected).toBeUndefined();
  });

  it("連打対策のバインディングが落ちていても止めず、落ちていることを warn で残す", async () => {
    // Arrange
    const env = envWith(new FakeRateLimiter({ allowance: 1, down: true }));
    let rejected: number | undefined = 0;

    // Act
    const lines = await captureConsole(async () => {
      rejected = await serverFnRejection(post({ "content-length": "2" }), env, createLogger("info"));
    });

    // Assert
    expect(rejected).toBeUndefined();
    expect(lines).toEqual([{ level: "warn", entry: expect.objectContaining({ message: "rate limiter unavailable" }) }]);
  });
});

describe("応答", () => {
  it("見出しとリクエスト ID を付ける", () => {
    // Act
    const res = decorate(new Response("ok"), "ray-1");

    // Assert
    expect(Object.fromEntries(res.headers)).toMatchObject({
      "x-request-id": "ray-1",
      // HTTPS だけで来るように、180日
      "strict-transport-security": "max-age=15552000; includeSubDomains",
      "x-content-type-options": "nosniff",
      "x-frame-options": "SAMEORIGIN",
      "referrer-policy": "strict-origin-when-cross-origin",
    });
  });

  it.for([
    { status: 200, level: "log", message: "request" },
    { status: 403, level: "warn", message: "request rejected" },
    { status: 500, level: "error", message: "request failed" },
  ])("ログの重さは状態の番号で決める（$status は $level）", async ({ status, level, message }) => {
    // Arrange
    const log = createLogger("info");

    // Act
    const lines = await captureConsole(() => logResponse(log, { method: "POST", path: "/_serverFn/x", ms: 1, status }));

    // Assert
    expect(lines).toEqual([{ level, entry: expect.objectContaining({ message, status }) }]);
  });
});

describe("WebSocket の接続のオリジン（isSameOrigin）", () => {
  it.for([
    ["同じオリジン", "https://party.example", true],
    ["別のオリジン", "https://evil.example", false],
    ["ポートが違う", "https://party.example:8443", false],
    ["Origin がない", null, false],
  ] as const)("%s なら %s", ([, origin, expected]) => {
    // Arrange
    const request = new Request("https://party.example/parties/room/1234", {
      headers: origin === null ? {} : { origin },
    });

    // Act
    const same = isSameOrigin(request);

    // Assert
    expect(same).toBe(expected);
  });
});
