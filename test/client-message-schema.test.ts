import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";
import { ClientMessageSchema, PassSchema, type AdminAction } from "../src/shared/protocol";

// 端末から WebSocket で届くメッセージは、ルームに通す前にこの形で確かめる（src/server/room.server.ts）。
// ここでは Node だけで、どの操作が通り、どれが断られるかを確かめる（workerd の中のテストは mutator で流せないため）

const parse = (message: unknown) => v.safeParse(ClientMessageSchema, message);

/** 司会者の操作の全部と、それぞれに要る項目。 */
const ADMIN_ACTIONS: AdminAction[] = [
  { kind: "updateSettings", settings: { songCount: 5 } },
  { kind: "addTeam" },
  { kind: "startGame" },
  { kind: "changeArtist", artistId: "artist-a" },
  { kind: "showTitle", songId: "a1" },
  { kind: "betStart" },
  { kind: "abort" },
  { kind: "reveal" },
  { kind: "undo" },
  { kind: "nextSong", songId: "a2" },
  { kind: "final" },
  { kind: "end" },
  { kind: "playAgain" },
  { kind: "close" },
  { kind: "demoStart" },
  { kind: "demoReveal" },
  { kind: "demoRetry" },
  { kind: "demoEnd" },
];

describe("司会者の操作", () => {
  it("どの操作も、版番号を付ければそのまま通る", () => {
    for (const action of ADMIN_ACTIONS) {
      // Act
      const result = parse({ type: "admin", expectedVersion: 3, action });

      // Assert
      expect(result, action.kind).toMatchObject({
        success: true,
        output: { type: "admin", expectedVersion: 3, action },
      });
    }
  });

  it("歌手や曲を選ぶ操作は、選んだ ID がなければ断る", () => {
    for (const kind of ["changeArtist", "showTitle", "nextSong"]) {
      // Act
      const result = parse({ type: "admin", expectedVersion: 3, action: { kind } });

      // Assert
      expect(result.success, kind).toBe(false);
    }
  });

  it("設定の変更は、決まった選択肢のほかの値を断る", () => {
    // Act
    const result = parse({
      type: "admin",
      expectedVersion: 3,
      action: { kind: "updateSettings", settings: { songCount: 7 } },
    });

    // Assert
    expect(result.success).toBe(false);
  });

  it("知らない操作と、空の操作名は断る", () => {
    for (const kind of ["openDoor", ""]) {
      // Act
      const result = parse({ type: "admin", expectedVersion: 3, action: { kind } });

      // Assert
      expect(result.success, JSON.stringify(kind)).toBe(false);
    }
  });
});

describe("チップを置く、外す", () => {
  it("置くときは操作番号、ワード、チップの額、外すときは操作番号と外すチップを付ければ通る", () => {
    // Arrange
    const placeMessage = { type: "bet.place", opId: "op1", wordId: "a-sky", amount: 100 };
    const undoMessage = { type: "bet.undo", opId: "op2", target: "op1" };

    // Act
    const results = [parse(placeMessage), parse(undoMessage)];

    // Assert: 断られたときも output は入るので、通ったこと（success）も見る
    expect(results).toMatchObject([
      { success: true, output: placeMessage },
      { success: true, output: undoMessage },
    ]);
  });

  it("チップにない額と、種類のないメッセージは断る", () => {
    for (const message of [
      { type: "bet.place", opId: "op1", wordId: "a-sky", amount: 30 },
      { type: "", opId: "op1", target: "op0" },
      { opId: "op1", target: "op0" },
    ]) {
      // Act
      const result = parse(message);

      // Assert
      expect(result.success, JSON.stringify(message)).toBe(false);
    }
  });
});

describe("参加証", () => {
  it("部屋番号、メンバーの ID、合言葉がそろっていれば通る", () => {
    // Arrange
    const pass = { code: "0421", memberId: "m1", token: "secret" };

    // Act
    const result = v.safeParse(PassSchema, pass);

    // Assert
    expect(result).toMatchObject({ success: true, output: pass });
  });

  it("どれかが欠けたもの、空のもの、部屋番号が4桁でないものは断る", () => {
    for (const pass of [
      { code: "0421", memberId: "m1" },
      { code: "0421", token: "secret" },
      { memberId: "m1", token: "secret" },
      { code: "0421", memberId: "", token: "secret" },
      { code: "421", memberId: "m1", token: "secret" },
    ]) {
      // Act
      const result = v.safeParse(PassSchema, pass);

      // Assert
      expect(result.success, JSON.stringify(pass)).toBe(false);
    }
  });
});
