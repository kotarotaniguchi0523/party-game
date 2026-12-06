import { describe, expect, it } from "vite-plus/test";
import * as atoms from "../src/client/atoms";
import type { AdminAction } from "../src/shared/protocol";
import { bettingView, roomStore } from "./room-store";

// 司会者の操作の流れ。大事な操作は確認ダイアログで聞き、送ったら返事が来るまで次を受け付けない。
// ほかのタブ（同じ参加証）への返事や、つなぎ直しでは、この端末で開いている確認ダイアログを閉じない

const CONFIRMED: AdminAction["kind"][] = ["reveal", "final", "end", "playAgain", "close"];

describe("確認ダイアログ", () => {
  it("開示、最終結果、終了、もう一度遊ぶ、閉じるは、送る前に確認を聞く", () => {
    for (const kind of CONFIRMED) {
      // Arrange
      const { store, sent } = roomStore();
      const action = { kind } as AdminAction;

      // Act
      store.set(atoms.requestAdmin, action);

      // Assert
      expect(store.get(atoms.confirm), kind).toEqual(action);
      expect(atoms.CONFIRM_QUESTION[kind]?.length, kind).toBeGreaterThan(0);
      expect(sent, kind).toEqual([]);
    }
  });

  it("確認する操作のうち、取り消しで戻せないのは、もう一度遊ぶと閉じるだけ", () => {
    // Act
    const noUndo = CONFIRMED.filter((kind) => atoms.NO_UNDO.has(kind));

    // Assert
    expect(noUndo).toEqual(["playAgain", "close"]);
  });

  it("ほかのタブの操作を受け付けた知らせでは、開いている確認ダイアログを閉じない", () => {
    // Arrange
    const { store, receive } = roomStore();
    store.set(atoms.requestAdmin, { kind: "reveal" });

    // Act
    receive({ type: "admin.accepted" });

    // Assert
    expect(store.get(atoms.confirm)).toEqual({ kind: "reveal" });
  });

  it("局面の版番号が変わらない局面が届いても、開いている確認ダイアログを閉じない（つなぎ直しも同じ）", () => {
    // Arrange
    const { store, snapshot, reconnect } = roomStore();
    store.set(atoms.requestAdmin, { kind: "end" });

    // Act
    snapshot({ ...bettingView, members: [...bettingView.members, { id: "m3", nickname: "じろう", teamId: "t1" }] });
    const afterLive = store.get(atoms.confirm);
    reconnect(bettingView);

    // Assert
    expect(afterLive).toEqual({ kind: "end" });
    expect(store.get(atoms.confirm)).toEqual({ kind: "end" });
  });
});

describe("返事を待っているあいだ", () => {
  it("ほかの操作を頼んでも、確認ダイアログを開かず、送りもしない", () => {
    // Arrange
    const { store, sent } = roomStore();
    store.set(atoms.requestAdmin, { kind: "abort" });

    // Act
    store.set(atoms.requestAdmin, { kind: "end" });

    // Assert
    expect(store.get(atoms.confirm)).toBeNull();
    expect(store.get(atoms.adminBusy)).toBe(true);
    expect(sent).toEqual([{ type: "admin", expectedVersion: 3, action: { kind: "abort" } }]);
  });

  it("やめる操作をしても、返事を待つのはやめない", () => {
    // Arrange
    const { store } = roomStore();
    store.set(atoms.requestAdmin, { kind: "abort" });

    // Act
    store.set(atoms.cancelAdmin);

    // Assert
    expect(store.get(atoms.adminBusy)).toBe(true);
  });
});
