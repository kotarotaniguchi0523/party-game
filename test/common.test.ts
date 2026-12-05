import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createLogger } from "../src/server/log.server";
import { decorate, logResponse, SERVER_FN_MAX_BYTES, serverFnRejection } from "../src/server/common.server";

afterEach(() => vi.restoreAllMocks());

const envWith = (limit: () => Promise<{ success: boolean }>) => ({ API_RATE_LIMITER: { limit } }) as unknown as Env;
const allow = envWith(async () => ({ success: true }));
const post = (headers: Record<string, string>) =>
  new Request("https://example.com/_serverFn/x", { method: "POST", headers });

describe("サーバー関数の手前の制限", () => {
  const log = createLogger("error");

  it("POST は Content-Length が 16KB 以下のものだけ通す（ないときも 413）", async () => {
    expect(await serverFnRejection(post({ "content-length": "12" }), allow, log)).toBeUndefined();
    expect(
      await serverFnRejection(post({ "content-length": String(SERVER_FN_MAX_BYTES) }), allow, log),
    ).toBeUndefined();
    expect(await serverFnRejection(post({ "content-length": String(SERVER_FN_MAX_BYTES + 1) }), allow, log)).toBe(413);
    expect(await serverFnRejection(post({}), allow, log)).toBe(413);
    expect(await serverFnRejection(post({ "content-length": "abc" }), allow, log)).toBe(413);
  });

  it("連打は 429。接続元の IP ごとに数える", async () => {
    const limit = vi.fn(async () => ({ success: false }));
    expect(
      await serverFnRejection(post({ "content-length": "2", "cf-connecting-ip": "203.0.113.1" }), envWith(limit), log),
    ).toBe(429);
    expect(limit).toHaveBeenCalledWith({ key: "203.0.113.1" });
  });

  it("連打対策のバインディングが落ちていても止めない", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = envWith(() => Promise.reject(new Error("down")));
    expect(await serverFnRejection(post({ "content-length": "2" }), broken, createLogger("info"))).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ message: "rate limiter unavailable" }));
  });
});

describe("応答", () => {
  it("見出しとリクエスト ID を付ける", () => {
    const res = decorate(new Response("ok"), "ray-1");
    expect(res.headers.get("x-request-id")).toBe("ray-1");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  });

  it("ログの重さは状態の番号で決める（5xx は error、4xx は warn）", () => {
    const info = vi.spyOn(console, "log").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const log = createLogger("info");
    const fields = { method: "POST", path: "/_serverFn/x", ms: 1 };
    logResponse(log, { ...fields, status: 200 });
    logResponse(log, { ...fields, status: 403 });
    logResponse(log, { ...fields, status: 500 });
    expect(info).toHaveBeenCalledWith(expect.objectContaining({ message: "request", status: 200 }));
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ message: "request rejected", status: 403 }));
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ message: "request failed", status: 500 }));
  });
});
