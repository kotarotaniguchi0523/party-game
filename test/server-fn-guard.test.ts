import { describe, expect, it } from "vite-plus/test";
import { decorate, serverFnRejection } from "../src/server/common.server";
import { createLogger } from "../src/server/log.server";

// サーバー関数の手前の制限と、応答に付ける見出しのうち、ほかのテストで確かめていないもの。
// 連打対策のバインディング（API_RATE_LIMITER）は外の境界なので、いつも通す偽物にする

const allow = { API_RATE_LIMITER: { limit: async () => ({ success: true }) } } as unknown as Env;

describe("大きさの制限", () => {
  it("GET には Content-Length がなくても 413 にしない", async () => {
    // Arrange
    const request = new Request("https://example.com/_serverFn/x", { method: "GET" });

    // Act
    const rejection = await serverFnRejection(request, allow, createLogger("error"));

    // Assert
    expect(rejection).toBeUndefined();
  });
});

describe("応答の見出し", () => {
  it("HTTPS だけで来るように、180日の Strict-Transport-Security を付ける", () => {
    // Act
    const response = decorate(new Response("ok"), "ray-1");

    // Assert
    expect(response.headers.get("strict-transport-security")).toBe("max-age=15552000; includeSubDomains");
  });
});
