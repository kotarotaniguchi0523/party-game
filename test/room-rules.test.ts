/**
 * ルームの context の決まり（残高は負にならない、1つの操作番号は1つの操作だけを指す、メンバーはあるチームにいる）を、
 * 機械の側で破れないこと。台帳の計算（domain/ledger.ts）は決まりを破る変更を返さず、機械を進める所（workflow/drive.ts）は
 * 決まりを破った状態を渡さない。ふつうの操作では起きないので、台帳を直に呼び、壊した保存から戻した状態で確かめる。
 */
import { describe, expect, it } from "vite-plus/test";
import { placeBet, undoBet } from "../src/server/room/domain/ledger";
import type { Ledger } from "../src/server/room/domain/ledger";
import { fromSaved } from "../src/server/room/usecase/saved";
import type { SavedRoom } from "../src/server/room/usecase/saved";
import { stepDemo, stepRoom } from "../src/server/room/workflow/drive";
import { artistA, datasets } from "./datasets";
import savedRooms from "./saved-rooms.json";

const board = artistA.words;
const word = board[0]!.id;
/** チップを1枚置き、1枚取り消した台帳。 */
const ledger: Ledger = {
  coins: { t1: 500 },
  bets: [{ opId: "placed", memberId: "id1", teamId: "t1", wordId: word, amount: 100 }],
  undone: [{ opId: "undone", memberId: "id1", teamId: "t1", target: "gone" }],
};

/** 保存したルーム（`saved-rooms.json` の1つ）の context を `change` で変えてから戻した状態。 */
function restored(name: string, change?: (saved: SavedRoom) => void) {
  const saved = structuredClone(savedRooms.find((each) => each.name === name)!.stored.saved) as unknown as SavedRoom;
  change?.(saved);
  return fromSaved(datasets, saved)!;
}
const contextOf = (persisted: unknown) => (persisted as { context: Record<string, unknown> }).context;

describe("台帳は、決まりを破る変更を返さない", () => {
  it.for(["placed", "undone"])("もう使った操作番号（%s）では、チップを置けない", (opId) => {
    // Act
    const next = placeBet(ledger, { opId, memberId: "id1", teamId: "t1", wordId: word, amount: 10 }, board);

    // Assert
    expect(next).toBe("invalid");
  });

  it.for(["placed", "undone"])("もう使った操作番号（%s）では、チップを外せない", (opId) => {
    // Act
    const next = undoBet(ledger, { opId, memberId: "id1", target: "placed" });

    // Assert
    expect(next).toBe("invalid");
  });

  it("新しい操作番号なら、置けて、外せる", () => {
    // Act
    const placed = placeBet(ledger, { opId: "new", memberId: "id1", teamId: "t1", wordId: word, amount: 10 }, board);
    const undone = undoBet(ledger, { opId: "new", memberId: "id1", target: "placed" });

    // Assert
    expect(placed).toMatchObject({ coins: { t1: 490 }, bets: [{ opId: "placed" }, { opId: "new" }] });
    expect(undone).toMatchObject({ coins: { t1: 600 }, bets: [], undone: [{ opId: "undone" }, { opId: "new" }] });
  });

  it("残高を超えるチップは置けない", () => {
    // Arrange
    const poor = { ...ledger, coins: { t1: 499 } };

    // Act
    const next = placeBet(poor, { opId: "new", memberId: "id1", teamId: "t1", wordId: word, amount: 500 }, board);

    // Assert
    expect(next).toBe("insufficient");
  });
});

describe("機械を進める所は、決まりを破った状態を渡さない", () => {
  it.for<{ name: string; change: (context: Record<string, unknown>) => void }>([
    {
      name: "ないチームのメンバー",
      change: (context) => {
        (context.members as unknown[]).push({ id: "id9", nickname: "キャロル", teamId: "t9" });
      },
    },
    {
      name: "負の残高",
      change: (context) => {
        context.coins = { t1: -10_000, t2: 0 };
      },
    },
  ])("本番: $name のまま進めようとすると投げる", ({ change }) => {
    // Arrange
    const { room } = restored("受付中", (saved) => change(contextOf(saved.room)));

    // Act
    const step = () => stepRoom(datasets, room, { type: "abort" });

    // Assert
    expect(step).toThrow("room rules broken");
  });

  it("デモ: 負の残高のまま進めようとすると投げる", () => {
    // Arrange
    const { demo } = restored("ロビーのデモ", (saved) => {
      contextOf(saved.demo).coins = { t1: -10 };
    });

    // Act
    const step = () => stepDemo(demo, { type: "addTeam", teamId: "t9" });

    // Assert
    expect(step).toThrow("room rules broken");
  });

  it("決まりを守っている状態は、そのまま進む。受け付けない操作は null", () => {
    // Arrange
    const { room } = restored("受付中");

    // Act
    const aborted = stepRoom(datasets, room, { type: "abort" });
    const refused = stepRoom(datasets, room, { type: "close" });

    // Assert
    expect(aborted?.value).toBe("titleShown");
    expect(refused).toBeNull();
  });
});
