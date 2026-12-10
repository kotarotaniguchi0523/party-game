/**
 * ルームの保存した形の検査（Valibot のスキーマ）。Durable Object は休止から起きたときに保存を読み、ここで形を確かめてから戻す。
 * `saved-rooms.json` は、層に分ける前のコード（RoomCore のクラス）がいろいろな局面で書いた保存。新しい検査が断ると、
 * 本番で進行中のルームが捨てられるので、これが必ず通ることを確かめる。機械の版3で足した同期（sync）は、足す前の形でも
 * 通ることを見るため入れていない（版の印だけを3にした）。
 */
import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";
import { LedgerSchema } from "../src/server/room/domain/ledger";
import { RoomContextSchema } from "../src/server/room/domain/room";
import savedRooms from "./saved-rooms.json";

type SavedEntry = (typeof savedRooms)[number];
const contextOf = (entry: SavedEntry) => structuredClone(entry.stored.saved.room.context) as Record<string, unknown>;

describe("保存した形の検査", () => {
  it.for(savedRooms)("$name: 前のコードが書いたルームの context は通る", (entry) => {
    // Act
    const parsed = v.safeParse(RoomContextSchema, entry.stored.saved.room.context);

    // Assert
    expect(parsed.issues).toBeUndefined();
  });

  it.for(savedRooms.filter((entry) => entry.stored.saved.demo !== null))(
    "$name: 前のコードが書いたデモの台帳は通る",
    (entry) => {
      // Act
      const parsed = v.safeParse(LedgerSchema, entry.stored.saved.demo?.context);

      // Assert
      expect(parsed.issues).toBeUndefined();
    },
  );

  it("残高が 0 のチームのある台帳は通る", () => {
    // Arrange: 受付中の保存の残高を 0 にする
    const context = { ...contextOf(savedRooms.find((entry) => entry.name === "受付中")!), coins: { t1: 0, t2: 0 } };

    // Act
    const parsed = v.safeParse(RoomContextSchema, context);

    // Assert
    expect(parsed.issues).toBeUndefined();
  });

  it.for<{ name: string; corrupt: (context: Record<string, unknown>) => Record<string, unknown> }>([
    { name: "負の残高", corrupt: (context) => ({ ...context, coins: { t1: -10 } }) },
    {
      name: "置いたチップと取り消しで同じ操作番号",
      corrupt: (context) => {
        const [bet] = context.bets as { opId: string }[];
        return { ...context, undone: [{ opId: bet!.opId, memberId: "id1", teamId: "t1", target: "x" }] };
      },
    },
    {
      name: "ないチームのメンバー（ほかのメンバーはあるチームにいる）",
      corrupt: (context) => ({
        ...context,
        members: [...(context.members as unknown[]), { id: "id9", nickname: "キャロル", teamId: "t9" }],
      }),
    },
    {
      name: "形の合わない最高配当",
      corrupt: (context) => ({
        ...context,
        rounds: [{ artistId: "artist-a", songId: "a1", bestHits: [{ teamId: "t1" }], bestGain: null }],
      }),
    },
    { name: "形の合わない開示の前の点数", corrupt: (context) => ({ ...context, beforeReveal: { coins: {} } }) },
    { name: "選べない設定", corrupt: (context) => ({ ...context, settings: { initialCoins: 7 } }) },
    { name: "部屋番号でない", corrupt: (context) => ({ ...context, code: "12" }) },
  ])("$name の context は断る", ({ corrupt }) => {
    // Arrange: 受付中の保存（チップと取り消しがある）を壊す
    const context = corrupt(contextOf(savedRooms.find((entry) => entry.name === "受付中")!));

    // Act
    const parsed = v.safeParse(RoomContextSchema, context);

    // Assert
    expect(parsed.success).toBe(false);
  });
});
