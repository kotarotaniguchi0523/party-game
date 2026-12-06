import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { createLogger, serializeError } from "../src/server/log.server";

// 構造化ログの形。Workers Logs へは console に出したオブジェクトが届くので、console を外の境界として、
// 出したものをメモリに集める偽物に差し替えて確かめる

type Line = { method: "log" | "warn" | "error"; entry: unknown };
let lines: Line[];
const original = { log: console.log, warn: console.warn, error: console.error };

beforeEach(() => {
  lines = [];
  console.log = (entry: unknown) => void lines.push({ method: "log", entry });
  console.warn = (entry: unknown) => void lines.push({ method: "warn", entry });
  console.error = (entry: unknown) => void lines.push({ method: "error", entry });
});

afterEach(() => {
  Object.assign(console, original);
});

describe("ログの重さ", () => {
  it("LOG_LEVEL が debug なら debug も出す", () => {
    // Arrange
    const log = createLogger("debug", { room: "0421" });

    // Act
    log.debug("detail", { step: 1 });

    // Assert
    expect(lines).toEqual([{ method: "log", entry: { level: "debug", message: "detail", room: "0421", step: 1 } }]);
  });

  it("知らない LOG_LEVEL は info として扱う（debug は出さず、info から出す）", () => {
    // Arrange
    const log = createLogger("verbose");

    // Act
    log.debug("detail");
    log.info("request");

    // Assert
    expect(lines).toEqual([{ method: "log", entry: { level: "info", message: "request" } }]);
  });

  it("error に例外を渡さなければ、error の項目を付けない", () => {
    // Arrange
    const log = createLogger("info");

    // Act
    log.error("request failed", undefined, { status: 500 });

    // Assert
    expect(lines).toEqual([{ method: "error", entry: { level: "error", message: "request failed", status: 500 } }]);
  });
});

describe("例外の直列化", () => {
  it("cause は3段までたどり、それより深いものは付けない", () => {
    // Arrange: e0 ← e1 ← e2 ← e3 ← e4 の順に cause でつながる
    const chain = ["e4", "e3", "e2", "e1", "e0"].reduce<Error | undefined>(
      (cause, message) => new Error(message, cause ? { cause } : undefined),
      undefined,
    )!;

    // Act
    const out = serializeError(chain);

    // Assert
    const depthOf = (fields: Record<string, unknown>): string[] => [
      fields.message as string,
      ...(fields.cause ? depthOf(fields.cause as Record<string, unknown>) : []),
    ];
    expect(depthOf(out)).toEqual(["e0", "e1", "e2", "e3"]);
  });

  it("cause のない Error には、cause の項目を付けない", () => {
    // Act
    const out = serializeError(new Error("e0"));

    // Assert
    expect(out).not.toHaveProperty("cause");
    expect(out).toMatchObject({ name: "Error", message: "e0" });
  });

  it("Error でないものは NonError として、文字列はそのまま、ほかは JSON にして残す", () => {
    // Act
    const outs = [serializeError("text"), serializeError({ code: 7 }), serializeError(undefined)];

    // Assert
    expect(outs).toEqual([
      { name: "NonError", message: "text" },
      { name: "NonError", message: '{"code":7}' },
      { name: "NonError", message: "undefined" },
    ]);
  });
});
