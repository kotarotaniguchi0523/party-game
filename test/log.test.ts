import { describe, expect, it } from "vite-plus/test";
import { createLogger, serializeError } from "../src/server/log.server";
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
});

describe("serializeError", () => {
  it("cause をたどって直列化する", () => {
    // Act
    const out = serializeError(new Error("outer", { cause: new Error("inner") }));

    // Assert
    expect(out).toMatchObject({ message: "outer", cause: { message: "inner" } });
  });

  it("Error でない値は NonError として文字にする", () => {
    // Act
    const out = serializeError("text");

    // Assert
    expect(out).toMatchObject({ name: "NonError", message: "text" });
  });
});
