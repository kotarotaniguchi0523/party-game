import { env, SELF } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { AppError } from "../../src/lib/errors";
import { createLogger, serializeError } from "../../src/lib/logger";
import { type ApiRoutes, apiRoutes } from "../../src/server/api";
import { createFetchHandler } from "../../src/server/handler";

// 1 リクエスト 1 行のアクセスログ（console.log）でテストの出力を埋めない
beforeEach(() => vi.spyOn(console, "log").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

const noStart = () => new Response("start", { status: 200 });

/** API の経路を足した入口をその場で作る（わざと失敗する経路でエラー処理を確かめる） */
const handlerWith = (routes: ApiRoutes) => createFetchHandler(noStart, { ...apiRoutes, ...routes });

describe("API", () => {
  it("health は環境名とリクエスト ID を返す", async () => {
    const res = await SELF.fetch("https://example.com/api/health", { headers: { "cf-ray": "ray-1" } });
    expect(res.status).toBe(200);
    expect(res.headers.get("x-request-id")).toBe("ray-1");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.json()).toMatchObject({ ok: true, environment: "production" });
  });

  it("存在しない API は JSON の 404 を返す", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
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

describe("入口", () => {
  it("API 以外は TanStack Start にリクエスト ID を context で渡す", async () => {
    const res = await SELF.fetch("https://example.com/room/0421", { headers: { "cf-ray": "ray-2" } });
    expect(await res.json()).toEqual({ start: true, path: "/room/0421", context: { requestId: "ray-2" } });
    expect(res.headers.get("x-request-id")).toBe("ray-2");
    expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  });

  it("サーバー関数に 16KB を超える中身は渡さない", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await SELF.fetch("https://example.com/_serverFn/abc", { method: "POST", body: "x".repeat(17 * 1024) });
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ error: { code: "payload_too_large" } });
  });

  it("ルームの WebSocket は同じサイトからだけつなぎ、挨拶を受け取る", async () => {
    const url = "https://example.com/parties/room/0421";
    const foreign = await SELF.fetch(url, { headers: { upgrade: "websocket", origin: "https://evil.example" } });
    expect(foreign.status).toBe(403);

    const res = await SELF.fetch(url, { headers: { upgrade: "websocket", origin: "https://example.com" } });
    expect(res.status).toBe(101);
    const ws = res.webSocket!;
    const hello = new Promise<unknown>((resolve) =>
      ws.addEventListener("message", (e) => resolve(JSON.parse(String(e.data)))),
    );
    ws.accept();
    expect(await hello).toMatchObject({ type: "hello", room: "0421" });
    ws.close();
  });
});

describe("エラーハンドリング", () => {
  it("想定外の例外は詳細を隠した 500 になり、スタックはログに残る", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const handler = handlerWith({
      "GET /api/__test/crash": () => {
        throw new Error("secret detail");
      },
    });
    const res = await handler(new Request("https://example.com/api/__test/crash"), env);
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
    const handler = handlerWith({
      "GET /api/__test/full": () => {
        throw new AppError(409, "room_full", "満員です", { details: { capacity: 8 } });
      },
    });
    const res = await handler(new Request("https://example.com/api/__test/full"), env);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: { code: "room_full", message: "満員です", details: { capacity: 8 } },
    });
    expect(error).not.toHaveBeenCalled();
  });

  it("連打対策のバインディングが落ちていても API は止めない", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = { ...env, API_RATE_LIMITER: { limit: () => Promise.reject(new Error("down")) } } as unknown as Env;
    const res = await createFetchHandler(noStart)(new Request("https://example.com/api/health"), broken);
    expect(res.status).toBe(200);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ message: "rate limiter unavailable" }));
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
