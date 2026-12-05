import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { createLogger, serializeError } from "../src/server/log.server";

afterEach(() => vi.restoreAllMocks());

describe("logger", () => {
  it("LOG_LEVEL 未満のログは出さない", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const logger = createLogger("info", { requestId: "r1" });
    logger.debug("hidden");
    logger.info("shown", { a: 1 });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith({ level: "info", message: "shown", requestId: "r1", a: 1 });
  });

  it("warn と error は console.warn / console.error に出す（Workers Logs のレベルと Issues に拾わせる）", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const logger = createLogger("info", { room: "0421" });
    logger.warn("rejected", { code: "late" });
    logger.error("failed", new Error("boom"));
    expect(warn).toHaveBeenCalledWith({ level: "warn", message: "rejected", room: "0421", code: "late" });
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ level: "error", room: "0421", error: expect.objectContaining({ message: "boom" }) }),
    );
  });

  it("cause をたどって直列化する", () => {
    const out = serializeError(new Error("outer", { cause: new Error("inner") }));
    expect(out).toMatchObject({ message: "outer", cause: { message: "inner" } });
    expect(serializeError("text")).toMatchObject({ name: "NonError", message: "text" });
  });
});
