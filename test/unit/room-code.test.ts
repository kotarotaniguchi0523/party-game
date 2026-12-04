import { describe, expect, it } from "vite-plus/test";
import * as v from "valibot";
import { generateRoomCode } from "../../src/shared/room-code";
import { JoinInput, RoomCode } from "../../src/shared/schema";

describe("部屋番号", () => {
  it("4 桁の数字を作る（先頭の 0 も残す）", () => {
    expect(generateRoomCode(() => 0)).toBe("0000");
    expect(generateRoomCode(() => 0.0421)).toBe("0421");
    expect(generateRoomCode(() => 0.99999)).toBe("9999");
    expect(v.is(RoomCode, generateRoomCode())).toBe(true);
  });

  it("参加の入力は部屋番号とニックネームを確かめる", () => {
    expect(v.is(JoinInput, { code: "0421", nickname: " たろう ", team: "A" })).toBe(true);
    expect(v.is(JoinInput, { code: "421", nickname: "たろう", team: "A" })).toBe(false);
    expect(v.is(JoinInput, { code: "0421", nickname: "   ", team: "A" })).toBe(false);
  });
});
