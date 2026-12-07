/**
 * Analytics Engine に書く 1 点（src/server/telemetry.server.ts の writeTelemetry）。知らせの点は test/reports.test.ts で、
 * workerd の中の本物の接続の点は test/worker/party.test.ts で確かめる。ここは、項目を省いた点（ルームへの接続の形）と、
 * 書けないときにも投げないこと。偽物は Analytics Engine のバインディング（FakeAnalyticsEngine）だけ。
 */
import { describe, expect, it } from "vite-plus/test";
import { writeTelemetry } from "../src/server/telemetry.server";
import { FakeAnalyticsEngine } from "./fakes";

/** Worker の env のうち、点を書くときに読むものだけ。 */
function envWith(telemetry: unknown): Env {
  return {
    ENVIRONMENT: "staging",
    CF_VERSION_METADATA: { id: "v-2", tag: "t-2", timestamp: "" },
    TELEMETRY: telemetry,
  } as unknown as Env;
}

const connect = {
  event: "connect",
  fingerprint: "connect",
  severity: "info",
  route: "/room/:code",
  userAgent:
    "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
} as const;

describe("Analytics Engine の点（writeTelemetry）", () => {
  it("省いた項目は、文字なら空、回数なら 1、ほかの数なら 0 で書く", () => {
    // Arrange
    const telemetry = new FakeAnalyticsEngine();

    // Act
    writeTelemetry(envWith(telemetry), connect);

    // Assert
    expect(telemetry.points).toEqual([
      {
        indexes: ["connect"],
        blobs: ["connect", "", "", "/room/:code", "", "v-2", "t-2", "chrome", "android", "info", "", "", "staging"],
        doubles: [1, 0, 0, 0, 0],
      },
    ]);
  });

  it.for([
    ["落ちている", new FakeAnalyticsEngine({ down: true })],
    ["ない", undefined],
  ] as const)("バインディングが%sときも投げない", ([, telemetry]) => {
    // Act
    const write = () => writeTelemetry(envWith(telemetry), connect);

    // Assert
    expect(write).not.toThrow();
  });
});
