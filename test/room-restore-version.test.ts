import { describe, expect, it } from "vite-plus/test";
import { RoomCore, type SavedRoom } from "../src/server/room-core";
import { lobbyRoom } from "./fixtures";

// 保存には機械の版が入る。ルームは長く残らないので、版の違う保存は移し替えずに捨てる（ルームはなかったことになる）

/** JSON を通した保存（Durable Object のストレージに置いた形）。 */
const stored = (core: RoomCore): SavedRoom => JSON.parse(JSON.stringify(core.save()));
const withVersion = (persisted: SavedRoom["room"], version: string): SavedRoom["room"] => ({
  ...persisted,
  machine: { id: persisted.machine!.id, version },
});

describe("機械の版が違う保存", () => {
  it("ルームの機械の版が違えば戻さない", () => {
    // Arrange
    const { core, deps } = lobbyRoom();
    const saved = stored(core);

    // Act
    const sameVersion = RoomCore.restore(deps, saved);
    const otherVersion = RoomCore.restore(deps, { ...saved, room: withVersion(saved.room, "0") });

    // Assert
    expect(sameVersion?.view()).toEqual(core.view());
    expect(otherVersion).toBeNull();
  });

  it("デモを開いていれば、デモの機械の版が違うときも戻さない", () => {
    // Arrange
    const { core, deps, go } = lobbyRoom();
    go({ kind: "demoStart" });
    const saved = stored(core);

    // Act
    const sameVersion = RoomCore.restore(deps, saved);
    const otherVersion = RoomCore.restore(deps, { ...saved, demo: withVersion(saved.demo!, "0") });

    // Assert
    expect(sameVersion?.view()).toEqual(core.view());
    expect(otherVersion).toBeNull();
  });
});
