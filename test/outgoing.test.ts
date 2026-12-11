/** 端末へ送る文（src/server/room/service/outgoing.ts）。全員への局面は、端末が持っている局面からの差分にする。 */
import { describe, expect, it } from "vite-plus/test";
import { patchOf, prepare } from "../src/server/room/service/outgoing";
import { serverTime } from "../src/shared/protocol";
import type { RoomView, ServerMessage, SyncView } from "../src/shared/protocol";
import { lobbyRoom } from "./fixtures";

const glow = (id: string) => ({ id, wordId: `w-${id}`, at: serverTime(1000) });
const sync = (ids: readonly string[], offsetMs = 0): SyncView => ({
  startedAt: serverTime(0),
  offsetMs,
  durationMs: null,
  ended: false,
  glows: ids.map((id) => glow(id)),
});
const base = (): RoomView => lobbyRoom().core.view();
const snapshot = (view: RoomView): ServerMessage => ({ type: "room.snapshot", serverNow: serverTime(5), view });
const sent = (texts: readonly { text: string }[]) => texts.map(({ text }) => JSON.parse(text) as unknown);

describe("差分", () => {
  it("何も変わっていなければ null", () => {
    // Arrange
    const view = base();

    // Act
    const patch = patchOf(view, structuredClone(view));

    // Assert
    expect(patch).toBeNull();
  });

  it("変わった項目だけを載せる", () => {
    // Arrange
    const before = base();
    const after = { ...before, version: before.version + 1, hostId: null };

    // Act
    const patch = patchOf(before, after);

    // Assert
    expect(patch).toStrictEqual({ view: { version: before.version + 1, hostId: null } });
  });

  it("曲中に発光が増えただけなら、同期ごとではなく増えた発光だけを載せる", () => {
    // Arrange
    const before = { ...base(), sync: sync(["o0", "o1"]) };
    const after = { ...before, sync: sync(["o0", "o1", "o2", "o3"]) };

    // Act
    const patch = patchOf(before, after);

    // Assert
    expect(patch).toStrictEqual({ view: {}, glows: [glow("o2"), glow("o3")] });
  });

  it.for([
    ["発光のほかも変わった", sync(["o0"]), sync(["o0", "o1"], 500)],
    ["前の発光が入れ替わった", sync(["o0", "o1"]), sync(["x0", "o1", "o2"])],
    ["発光が減った", sync(["o0", "o1"]), sync(["o0"])],
    ["数が同じで中身が違う", sync(["o0"]), sync(["x0"])],
    ["同期が始まった", null, sync(["o0"])],
    ["同期が終わった", sync(["o0"]), null],
  ] as const)("%s ときは、同期ごと載せる", ([, from, to]) => {
    // Arrange
    const before = { ...base(), sync: from };
    const after = { ...before, sync: to };

    // Act
    const patch = patchOf(before, after);

    // Assert
    expect(patch).toStrictEqual({ view: { sync: to } });
  });
});

describe("送る文", () => {
  it("持っている局面がなければ、全員への局面は全体に番号を付けて送り、その局面を持たせる", () => {
    // Arrange
    const view = base();

    // Act
    const prepared = prepare([{ to: "all", message: snapshot(view) }], { shared: null, rev: 7 });

    // Assert
    expect(sent(prepared.texts)).toEqual([{ ...snapshot(view), rev: 8 }]);
    expect({ shared: prepared.shared, rev: prepared.rev }).toEqual({ shared: view, rev: 8 });
  });

  it("持っている局面があれば、その番号からの差分を、番号を1つ進めて送る", () => {
    // Arrange
    const before = base();
    const after = { ...before, version: before.version + 1 };

    // Act
    const prepared = prepare([{ to: "all", message: snapshot(after) }], { shared: before, rev: 7 });

    // Assert
    expect(sent(prepared.texts)).toEqual([
      { type: "room.patch", serverNow: 5, base: 7, rev: 8, view: { version: before.version + 1 } },
    ]);
    expect(prepared.rev).toBe(8);
  });

  it("変わっていない全員への局面は送らず、番号も進めない", () => {
    // Arrange
    const view = base();

    // Act
    const prepared = prepare([{ to: "all", message: snapshot(view) }], { shared: view, rev: 7 });

    // Assert
    expect(prepared).toEqual({ texts: [], shared: view, rev: 7 });
  });

  it("1人への局面は全体を、いまの番号で送る（持っている局面は変えない）", () => {
    // Arrange
    const view = base();
    const to = { memberId: "m1" };

    // Act
    const prepared = prepare([{ to, message: snapshot(view) }], { shared: null, rev: 7 });

    // Assert
    expect(prepared.texts).toEqual([{ to, text: JSON.stringify({ ...snapshot(view), rev: 7 }) }]);
    expect({ shared: prepared.shared, rev: prepared.rev }).toEqual({ shared: null, rev: 7 });
  });

  it("局面でない知らせは、そのまま送る", () => {
    // Arrange
    const message: ServerMessage = { type: "admin.accepted" };

    // Act
    const prepared = prepare([{ to: "all", message }], { shared: null, rev: 7 });

    // Assert
    expect(sent(prepared.texts)).toEqual([message]);
    expect(prepared.rev).toBe(7);
  });

  it("前に返した結果を次に渡しても、送るのはこの回の文だけ", () => {
    // Arrange
    const before = base();
    const first = prepare([{ to: "all", message: snapshot(before) }], { shared: null, rev: 0 });
    const message: ServerMessage = { type: "admin.accepted" };

    // Act
    const prepared = prepare([{ to: "all", message }], first);

    // Assert
    expect(sent(prepared.texts)).toEqual([message]);
  });
});
