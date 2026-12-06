import { isNotFound } from "@tanstack/react-router";
import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";
import { parseRoomParams, RoomCodeParamSchema, RoomSearchSchema } from "../src/client/room-url";

/** `parseRoomParams` が投げたもの。投げなければ null。 */
const thrownBy = (code: string) => {
  try {
    parseRoomParams({ code });
    return null;
  } catch (error) {
    return error;
  }
};

describe("parseRoomParams", () => {
  it("4桁の数字は、そのまま部屋番号として返す", () => {
    // Act
    const params = parseRoomParams({ code: "0042" });

    // Assert
    expect(params).toEqual({ code: "0042" });
  });

  it.for(["", "123", "12345", "12ab", "１２３４", " 1234", "あ"])(
    "4桁の数字でなければ notFound を投げる: 「%s」",
    (code) => {
      // Act
      const thrown = thrownBy(code);

      // Assert
      expect(isNotFound(thrown)).toBe(true);
    },
  );
});

describe("RoomCodeParamSchema", () => {
  it.for([
    { code: "0000", ok: true },
    { code: "9999", ok: true },
    { code: "999", ok: false },
    { code: "abcd", ok: false },
  ])("部屋番号として確かめられるのは4桁の数字だけ: $code", ({ code, ok }) => {
    // Act
    const result = v.safeParse(RoomCodeParamSchema, code);

    // Assert
    expect(result.success).toBe(ok);
  });
});

describe("RoomSearchSchema", () => {
  /** URL の search を経路が読んだ形（数や真偽は JSON として読まれる）で渡し、perf の値を取り出す。 */
  const perfOf = (search: Record<string, unknown>) => v.parse(RoomSearchSchema, search).perf;

  it("perf=1 は計測の表示の合図として残す", () => {
    // Act
    const perf = perfOf({ perf: 1 });

    // Assert
    expect(perf).toBe(1);
  });

  it("perf がなければ表示しない", () => {
    // Act
    const perf = perfOf({});

    // Assert
    expect(perf).toBeUndefined();
  });

  it.for<unknown>([0, 2, true, "1", "abc", "{", null, [1, 1], { on: 1 }])(
    "perf のほかの値や崩れた値は、投げずに捨てる: %j",
    (value) => {
      // Act
      const perf = perfOf({ perf: value });

      // Assert
      expect(perf).toBeUndefined();
    },
  );

  it("ほかの search の項目は持ち込まない", () => {
    // Act
    const search = v.parse(RoomSearchSchema, { perf: 1, debug: "yes" });

    // Assert
    expect(search).toEqual({ perf: 1 });
  });
});
