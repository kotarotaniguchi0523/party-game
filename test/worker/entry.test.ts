import { env, SELF } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createFetchHandler } from "../../src/server/handler";

// 1 リクエスト 1 行のアクセスログ（console.log）でテストの出力を埋めない
beforeEach(() => vi.spyOn(console, "log").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

describe("入口", () => {
  it("画面とサーバー関数は TanStack Start にリクエスト ID を context で渡す", async () => {
    const res = await SELF.fetch("https://example.com/room/0421", { headers: { "cf-ray": "ray-1" } });
    expect(await res.json()).toEqual({ start: true, path: "/room/0421", context: { requestId: "ray-1" } });
    expect(res.headers.get("x-request-id")).toBe("ray-1");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  });

  it("cf-ray がなければ UUID をリクエスト ID にし、アクセスログに残す", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const res = await SELF.fetch("https://example.com/?secret=1");
    const requestId = res.headers.get("x-request-id");
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ level: "info", message: "request", requestId, path: "/", status: 200 }),
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret");
  });

  it("サーバー関数に 16KB を超える中身は渡さない", async () => {
    const res = await SELF.fetch("https://example.com/_serverFn/abc", { method: "POST", body: "x".repeat(17 * 1024) });
    expect(res.status).toBe(413);
  });

  it("Start の想定外の例外は詳細を隠した 500 になり、スタックはログに残る", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const handler = createFetchHandler(() => {
      throw new Error("secret detail");
    });
    const res = await handler(new Request("https://example.com/", { headers: { "cf-ray": "ray-2" } }), env);
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(body).toContain("ray-2");
    expect(body).not.toContain("secret detail");
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({
        level: "error",
        message: "unhandled error",
        requestId: "ray-2",
        error: expect.objectContaining({ message: "secret detail", stack: expect.any(String) }),
      }),
    );
  });
});

describe("ルームの WebSocket", () => {
  const url = "https://example.com/parties/room/0421";

  it("よそのサイトや Origin のない接続は 403 で断る", async () => {
    const foreign = await SELF.fetch(url, { headers: { upgrade: "websocket", origin: "https://evil.example" } });
    expect(foreign.status).toBe(403);
    const anonymous = await SELF.fetch(url, { headers: { upgrade: "websocket" } });
    expect(anonymous.status).toBe(403);
  });

  it("同じサイトからつなぐとルームの Durable Object から挨拶が届く", async () => {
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

  it("HTTP でルームを直接たたく口はない", async () => {
    expect((await SELF.fetch(url)).status).toBe(404);
    expect((await SELF.fetch("https://example.com/parties/nope/0421")).status).toBe(400);
  });
});
