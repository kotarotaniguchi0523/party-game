import { describe, expect, it } from "vite-plus/test";
import { createLogger, makeLog, requestIdOf, serializeError } from "../src/server/log.server";
import { captureConsole } from "./fakes";

describe("logger", () => {
  it("LOG_LEVEL 未満のログは出さず、出すログには共通の項目を付ける", async () => {
    // Arrange
    const logger = createLogger("info", { requestId: "r1" });

    // Act
    const lines = await captureConsole(() => {
      logger.debug("hidden");
      logger.info("shown", { a: 1 });
    });

    // Assert
    expect(lines).toEqual([{ level: "log", entry: { level: "info", message: "shown", requestId: "r1", a: 1 } }]);
  });

  it("warn は console.warn に出す（Workers Logs のレベルに拾わせる）", async () => {
    // Arrange
    const logger = createLogger("info", { room: "0421" });

    // Act
    const lines = await captureConsole(() => logger.warn("rejected", { code: "late" }));

    // Assert
    expect(lines).toEqual([
      { level: "warn", entry: { level: "warn", message: "rejected", room: "0421", code: "late" } },
    ]);
  });

  it("error は console.error に、例外を直列化して出す（Workers Issues に拾わせる）", async () => {
    // Arrange
    const logger = createLogger("info", { room: "0421" });

    // Act
    const lines = await captureConsole(() => logger.error("failed", new Error("boom")));

    // Assert
    expect(lines).toEqual([
      {
        level: "error",
        entry: expect.objectContaining({
          level: "error",
          room: "0421",
          error: expect.objectContaining({ message: "boom" }),
        }),
      },
    ]);
  });

  it("LOG_LEVEL が debug なら debug も出す", async () => {
    // Arrange
    const logger = createLogger("debug", { room: "0421" });

    // Act
    const lines = await captureConsole(() => logger.debug("detail", { step: 1 }));

    // Assert
    expect(lines).toEqual([{ level: "log", entry: { level: "debug", message: "detail", room: "0421", step: 1 } }]);
  });

  it("知らない LOG_LEVEL は info として扱う（debug は出さず、info から出す）", async () => {
    // Arrange
    const logger = createLogger("verbose");

    // Act
    const lines = await captureConsole(() => {
      logger.debug("detail");
      logger.info("request");
    });

    // Assert
    expect(lines).toEqual([{ level: "log", entry: { level: "info", message: "request" } }]);
  });

  it("error に例外を渡さなければ、error の項目を付けない", async () => {
    // Arrange
    const logger = createLogger("info");

    // Act
    const lines = await captureConsole(() => logger.error("request failed", undefined, { status: 500 }));

    // Assert
    expect(lines).toEqual([{ level: "error", entry: { level: "error", message: "request failed", status: 500 } }]);
  });
});

describe("serializeError", () => {
  it("cause をたどって直列化する", () => {
    // Act
    const out = serializeError(new Error("outer", { cause: new Error("inner") }));

    // Assert
    expect(out).toMatchObject({ message: "outer", cause: { message: "inner" } });
  });

  it("cause は3段までたどり、それより深いものは付けない", () => {
    // Arrange: e0 ← e1 ← e2 ← e3 ← e4 の順に cause でつながる
    const e4 = new Error("e4");
    const chain = new Error("e0", {
      cause: new Error("e1", { cause: new Error("e2", { cause: new Error("e3", { cause: e4 }) }) }),
    });

    // Act
    const out = serializeError(chain);

    // Assert
    expect(out).toMatchObject({
      message: "e0",
      cause: { message: "e1", cause: { message: "e2", cause: { message: "e3" } } },
    });
    expect(out).not.toHaveProperty(["cause", "cause", "cause", "cause"]);
  });

  it("cause のない Error には、cause の項目を付けない", () => {
    // Act
    const out = serializeError(new Error("e0"));

    // Assert
    expect(out).toMatchObject({ name: "Error", message: "e0" });
    expect(out).not.toHaveProperty("cause");
  });

  it.for<{ input: unknown; message: string }>([
    { input: "text", message: "text" },
    { input: { code: 7 }, message: '{"code":7}' },
    { input: undefined, message: "undefined" },
  ])("Error でない値は NonError として、文字列はそのまま、ほかは JSON の文字にする: $message", ({ input, message }) => {
    // Act
    const out = serializeError(input);

    // Assert
    expect(out).toEqual({ name: "NonError", message });
  });
});

describe("リクエストごとのロガー", () => {
  it("リクエスト ID は Cloudflare の Ray ID（cf-ray）。端末が名乗る X-Request-Id は読まない", () => {
    // Arrange
    const request = new Request("https://example.com/", { headers: { "cf-ray": "8f1-NRT", "x-request-id": "mine" } });

    // Act
    const id = requestIdOf(request);

    // Assert
    expect(id).toBe("8f1-NRT");
  });

  it("cf-ray がなければ（手元の開発）、リクエストごとに違う UUID", () => {
    // Arrange
    const request = () => new Request("https://example.com/", { headers: { "x-request-id": "mine" } });

    // Act
    const ids = [requestIdOf(request()), requestIdOf(request())];

    // Assert
    expect(ids.every((id) => /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/u.test(id))).toBe(true);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it("どの行にも、リクエスト ID、環境、デプロイした版を付け、LOG_LEVEL 未満は出さない", async () => {
    // Arrange
    const env = { LOG_LEVEL: "warn", ENVIRONMENT: "staging", CF_VERSION_METADATA: { id: "v42" } } as unknown as Env;
    const log = makeLog(env, { requestId: "req-1" });

    // Act
    const lines = await captureConsole(() => {
      log.info("hidden");
      log.warn("shown");
    });

    // Assert
    expect(lines).toEqual([
      {
        level: "warn",
        entry: { level: "warn", message: "shown", requestId: "req-1", environment: "staging", version: "v42" },
      },
    ]);
  });

  it("リクエストのない行（アラームなど）にはリクエスト ID を作らず、きっかけを付ける。足した項目もどの行にも付く", async () => {
    // Arrange
    const env = { LOG_LEVEL: "info", ENVIRONMENT: "production", CF_VERSION_METADATA: { id: "v42" } } as unknown as Env;
    const log = makeLog(env, { trigger: "alarm" }, { room: "0421" });

    // Act
    const lines = await captureConsole(() => log.info("betting locked", { round: 1 }));

    // Assert
    expect(lines).toEqual([
      {
        level: "log",
        entry: {
          level: "info",
          message: "betting locked",
          trigger: "alarm",
          room: "0421",
          environment: "production",
          version: "v42",
          round: 1,
        },
      },
    ]);
    expect(lines[0]!.entry).not.toHaveProperty("requestId");
  });
});
