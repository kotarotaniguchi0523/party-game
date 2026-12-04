import { env, SELF } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/index";
import { AppError } from "../src/lib/errors";
import { createLogger, serializeError } from "../src/lib/logger";

afterEach(() => vi.restoreAllMocks());

describe("API", () => {
  it("health は環境名とリクエスト ID を返す", async () => {
    const res = await SELF.fetch("https://example.com/api/health");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-request-id")).toBeTruthy();
    expect(await res.json()).toMatchObject({ ok: true, environment: "production" });
  });

  it("存在しない API は JSON の 404 を返す", async () => {
    const res = await SELF.fetch("https://example.com/api/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: { code: "not_found" } });
  });

  it("クライアントのエラー報告を warn ログに残す", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await SELF.fetch("https://example.com/api/client-errors", {
      method: "POST",
      body: JSON.stringify({ message: "boom", line: 3 }),
    });
    expect(res.status).toBe(204);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        level: "warn",
        message: "client error",
        client: expect.objectContaining({ message: "boom", line: 3 }),
      }),
    );
  });

  it("壊れた報告は 400、大きすぎる報告は 413", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const post = (body: string) => SELF.fetch("https://example.com/api/client-errors", { method: "POST", body });
    expect((await post("not json")).status).toBe(400);
    expect((await post("[1]")).status).toBe(400);
    expect((await post(JSON.stringify({ message: "x".repeat(9000) }))).status).toBe(413);
  });
});

describe("エラーハンドリング", () => {
  it("想定外の例外は詳細を隠した 500 になり、スタックはログに残る", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const app = createApp((a) =>
      a.get("/api/__test/crash", () => {
        throw new Error("secret detail");
      }),
    );
    const res = await app.request("/api/__test/crash", {}, env);
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: { code: string; message: string; requestId: string } };
    expect(body.error.code).toBe("internal_error");
    expect(body.error.requestId).toBeTruthy();
    expect(JSON.stringify(body)).not.toContain("secret detail");
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({
        level: "error",
        message: "unhandled error",
        path: "/api/__test/crash",
        error: expect.objectContaining({ message: "secret detail", stack: expect.any(String) }),
      }),
    );
  });

  it("AppError は status と code をそのまま返し、4xx は error ログにしない", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const app = createApp((a) =>
      a.get("/api/__test/full", () => {
        throw new AppError(409, "room_full", "満員です", { details: { capacity: 8 } });
      }),
    );
    const res = await app.request("/api/__test/full", {}, env);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: { code: "room_full", message: "満員です", details: { capacity: 8 } },
    });
    expect(error).not.toHaveBeenCalled();
  });
});

describe("logger", () => {
  it("LOG_LEVEL 未満のログは出さない", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const logger = createLogger("info", { requestId: "r1" });
    logger.debug("hidden");
    logger.info("shown", { a: 1 });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith({ level: "info", message: "shown", requestId: "r1", a: 1 });
  });

  it("cause をたどって直列化する", () => {
    const out = serializeError(new Error("outer", { cause: new Error("inner") }));
    expect(out).toMatchObject({ message: "outer", cause: { message: "inner" } });
    expect(serializeError("text")).toMatchObject({ name: "NonError", message: "text" });
  });
});
