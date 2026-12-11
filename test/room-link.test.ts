/**
 * 端末とルームのつながり（src/client/room-link.ts）。届くメッセージは本物の RoomCore が作ったもの。
 * 偽物は外の境界だけ: WebSocket（FakeSocket）、タイマー（FakeTimers）、画面の切り替え（届いた change を覚えて、そのまま入れる）。
 */
import { describe, expect, it } from "vite-plus/test";
import * as atoms from "../src/client/atoms";
import type { Problem } from "../src/client/report";
import { linkRoom } from "../src/client/room-link";
import type { StageChange } from "../src/client/transition";
import { CLOSE_REFUSED } from "../src/shared/protocol";
import type { AdminAction, ServerMessage } from "../src/shared/protocol";
import { createRoomStore } from "../src/client/room-store";
import { FakeSocket, FakeTimers } from "./fakes";
import { bettingRoom, lobbyRoom, place } from "./fixtures";

type Room = ReturnType<typeof lobbyRoom>;

/** `memberId` の端末をつなぐ（まだ何も届いていない）。`frame` を渡すと、賭けの知らせを次のフレームまで溜める。 */
function link(memberId = "m1", frame?: (fire: () => void) => void) {
  const socket = new FakeSocket();
  const timers = new FakeTimers();
  const changes: (StageChange | null)[] = [];
  const problems: Problem[] = [];
  const room = linkRoom(memberId, {
    socket,
    after: timers.after,
    clock: () => timers.now,
    show: (change, update) => {
      changes.push(change);
      update();
    },
    report: (problem) => {
      problems.push(problem);
    },
    frame,
  });
  const deliver = (message: ServerMessage) => room.received(JSON.stringify(message));
  return { ...room, socket, timers, changes, problems, deliver };
}

/** つないで、ルームのデータセットと局面が届いた端末。 */
function synced(room: Room, memberId = room.alice) {
  const terminal = link(memberId);
  terminal.opened();
  terminal.deliver(room.core.data());
  terminal.deliver(room.core.snapshot());
  return terminal;
}

const RECONNECT_CODE = 1006;

describe("端末とルームのつながり", () => {
  it("新しい参加証でつなぐと、前の局面を持ち越さず「つないでいます」から始まる", () => {
    // Arrange
    const room = lobbyRoom();
    const before = synced(room);

    // Act
    const store = createRoomStore(room.bob);

    // Assert
    expect(before.store.get(atoms.snapshot)).not.toBeNull();
    expect({
      connection: store.get(atoms.connection),
      snapshot: store.get(atoms.snapshot),
      me: store.get(atoms.myId),
    }).toEqual({ connection: "connecting", snapshot: null, me: room.bob });
  });

  describe("届いたもの", () => {
    it("つながったら局面を待ち、局面が届いたら画面を出す", () => {
      // Arrange
      const room = lobbyRoom();
      const terminal = link(room.alice);
      terminal.opened();
      const waiting = terminal.store.get(atoms.connection);

      // Act
      terminal.deliver(room.core.data());
      terminal.deliver(room.core.snapshot());

      // Assert
      expect(waiting).toBe("syncing");
      expect(terminal.store.get(atoms.connection)).toBe("live");
      expect(terminal.store.get(atoms.snapshot)).toEqual(room.core.view());
      expect(terminal.store.get(atoms.myId)).toBe(room.alice);
    });

    it("つないだ直後の最初の局面と、データセットは、画面の切り替えにしない", () => {
      // Arrange
      const room = lobbyRoom();

      // Act
      const terminal = synced(room);

      // Assert
      expect(terminal.changes).toEqual([null, null]);
    });

    it.for<[string, AdminAction, StageChange | null]>([
      ["ロビーから始めると進む", { kind: "startGame" }, "stage-forward"],
      ["同じ局面のまま（チームを足した）は切り替えにしない", { kind: "addTeam" }, null],
    ])("局面が変わったときだけ画面の切り替えにする: %s", ([, action, expected]) => {
      // Arrange
      const room = lobbyRoom();
      const terminal = synced(room);
      room.go(action);

      // Act
      terminal.deliver(room.core.snapshot());

      // Assert
      expect(terminal.changes.at(-1)).toBe(expected);
      expect(terminal.store.get(atoms.snapshot)).toEqual(room.core.view());
    });

    it("pong は局面に入れない", () => {
      // Arrange
      const room = lobbyRoom();
      const terminal = synced(room);

      // Act
      terminal.received("pong");

      // Assert
      expect(terminal.changes).toHaveLength(2);
      expect(terminal.store.get(atoms.connection)).toBe("live");
      expect(terminal.problems).toEqual([]);
    });

    it("画面の操作は WebSocket に JSON で載せる", () => {
      // Arrange
      const room = bettingRoom();
      const terminal = synced(room);

      // Act
      terminal.store.set(atoms.placeBet, "a-summer");

      // Assert
      expect(terminal.socket.sent.map((text) => JSON.parse(text) as unknown)).toEqual([
        { type: "bet.place", opId: expect.any(String), wordId: "a-summer", amount: 10 },
      ]);
    });
  });

  describe("切れたとき", () => {
    it("断られたら（参加証が合わない）、もうつなぎ直さない", () => {
      // Arrange
      const terminal = link();

      // Act
      terminal.closed(CLOSE_REFUSED);
      terminal.closed(RECONNECT_CODE);

      // Assert
      expect(terminal.store.get(atoms.connection)).toBe("refused");
      expect(terminal.socket.closes).toBe(1);
    });

    it("局面が届いたあとに断られても、そのあと切れた知らせで、つなぎ直しを待つ形に戻さない", () => {
      // Arrange
      const terminal = synced(lobbyRoom());
      terminal.closed(CLOSE_REFUSED);

      // Act
      terminal.closed(RECONNECT_CODE);
      terminal.closed(CLOSE_REFUSED);

      // Assert
      expect(terminal.store.get(atoms.connection)).toBe("refused");
      expect(terminal.socket.closes).toBe(1);
    });

    it("局面が届いたあとに切れたら、つなぎ直しを待つ（閉じない）", () => {
      // Arrange
      const terminal = synced(lobbyRoom());

      // Act
      terminal.closed(RECONNECT_CODE);

      // Assert
      expect(terminal.store.get(atoms.connection)).toBe("reconnecting");
      expect(terminal.socket.closes).toBe(0);
    });

    it.for([
      [2, "connecting", 0],
      [3, "unreachable", 1],
    ] as const)("一度もつながらないまま %i 回切れたら %s（閉じた回数 %i）", ([times, expected, closes]) => {
      // Arrange
      const terminal = link();

      // Act
      for (let i = 0; i < times; i += 1) terminal.closed(RECONNECT_CODE);

      // Assert
      expect(terminal.store.get(atoms.connection)).toBe(expected);
      expect(terminal.socket.closes).toBe(closes);
    });
  });

  describe("サーバーへ知らせるつながりの問題", () => {
    it("スリープや電波の切り替えで切れてつなぎ直すだけなら、失敗としては知らせない（つなぎ直せた見本だけ）", () => {
      // Arrange
      const terminal = synced(lobbyRoom());

      // Act
      for (const code of [1000, 1001, 1005, 1006, 1012, 1013, 1014, 1015]) {
        terminal.closed(code);
        terminal.opened();
      }

      // Assert
      expect(terminal.problems.filter(({ detail }) => detail?.recovered !== true)).toEqual([]);
      expect(terminal.problems).toHaveLength(8);
    });

    it("断られた（4001）ことは知らせない（ルームが room connection refused に書く）", () => {
      // Arrange
      const terminal = link();

      // Act
      terminal.closed(CLOSE_REFUSED);

      // Assert
      expect(terminal.problems).toEqual([]);
    });

    it.for([1002, 1003, 1007, 1008, 1009, 1010, 1011])(
      "ふつうでない close の番号 %i は、番号を添えて知らせる",
      (code) => {
        // Arrange
        const terminal = synced(lobbyRoom());

        // Act
        terminal.closed(code);

        // Assert
        expect(terminal.problems).toEqual([{ kind: "socket", error: `socket closed (${code})`, detail: { code } }]);
        expect(terminal.store.get(atoms.connection)).toBe("reconnecting");
      },
    );

    it("一度もつながらないまま 3 回切れたら、あきらめたことを、試した回数を添えて知らせる", () => {
      // Arrange
      const terminal = link();
      terminal.closed(RECONNECT_CODE);
      terminal.closed(RECONNECT_CODE);
      const before = [...terminal.problems];

      // Act
      terminal.closed(RECONNECT_CODE);

      // Assert
      expect(before).toEqual([]);
      expect(terminal.problems).toEqual([
        { kind: "socket", error: "socket unreachable (1006)", detail: { code: 1006, tries: 3 } },
      ]);
    });

    it("つながっていた端末が、つながらないまま 5 回続けて切れたら、1 回だけ知らせる", () => {
      // Arrange
      const terminal = synced(lobbyRoom());
      for (let i = 0; i < 4; i += 1) terminal.closed(RECONNECT_CODE);
      const before = [...terminal.problems];

      // Act
      terminal.closed(RECONNECT_CODE);
      terminal.closed(RECONNECT_CODE);

      // Assert
      expect(before).toEqual([]);
      expect(terminal.problems).toEqual([
        { kind: "socket", error: "socket reconnect failing (1006)", detail: { code: 1006, tries: 5 } },
      ]);
    });

    it("つながり直したら、続けて切れた回数を数え直す", () => {
      // Arrange
      const terminal = synced(lobbyRoom());
      for (let i = 0; i < 4; i += 1) terminal.closed(RECONNECT_CODE);

      // Act
      terminal.opened();
      for (let i = 0; i < 4; i += 1) terminal.closed(RECONNECT_CODE);

      // Assert
      expect(terminal.problems.filter(({ detail }) => detail?.recovered !== true)).toEqual([]);
    });

    it("切れたあとにつなぎ直せたら、最初に切れてからつながるまでの時間と、切れた回数を、つなぎ直せた見本として知らせる", () => {
      // Arrange
      const terminal = synced(lobbyRoom());
      terminal.timers.advance(10_000);
      terminal.closed(RECONNECT_CODE);
      terminal.timers.advance(1500);
      terminal.closed(RECONNECT_CODE);
      terminal.timers.advance(2250);
      const before = [...terminal.problems];

      // Act
      terminal.opened();

      // Assert
      expect(before).toEqual([]);
      expect(terminal.problems).toEqual([
        { kind: "socket", error: "socket reconnected", detail: { recovered: true, ms: 3750, tries: 2 } },
      ]);
    });

    it("つなぎ直せた見本は、次に切れてからの時間と回数を数え直す", () => {
      // Arrange
      const terminal = synced(lobbyRoom());
      terminal.closed(RECONNECT_CODE);
      terminal.timers.advance(500);
      terminal.opened();
      terminal.timers.advance(60_000);
      terminal.closed(RECONNECT_CODE);
      terminal.timers.advance(800);

      // Act
      terminal.opened();

      // Assert
      expect(terminal.problems.map(({ detail }) => detail)).toEqual([
        { recovered: true, ms: 500, tries: 1 },
        { recovered: true, ms: 800, tries: 1 },
      ]);
    });

    it("切れずに続けてつながった（最初の接続、つながったままの知らせ）ときは、見本を知らせない", () => {
      // Arrange
      const terminal = link();
      terminal.opened();
      terminal.deliver(lobbyRoom().core.snapshot());

      // Act
      terminal.opened();

      // Assert
      expect(terminal.problems).toEqual([]);
    });

    it("最初の局面が届く前に切れてつながったときは、見本を知らせない（つなぎ直しではなく最初の接続）", () => {
      // Arrange
      const terminal = link();
      terminal.closed(RECONNECT_CODE);

      // Act
      terminal.opened();

      // Assert
      expect(terminal.problems).toEqual([]);
    });
  });

  describe("決まった形でないメッセージ", () => {
    it.for([
      ["JSON でない", "{oops", "server message is not JSON"],
      ["type のない", JSON.stringify({ view: {} }), "server message has unknown type"],
      ["知らない type の", JSON.stringify({ type: "room.secret", token: "t-123" }), "server message has unknown type"],
      ["オブジェクトでない", "42", "server message has unknown type"],
      ["null の", "null", "server message has unknown type"],
      ["Object の持ち物の名前の type の", JSON.stringify({ type: "toString" }), "server message has unknown type"],
    ] as const)("%s メッセージは、中身を添えずにわけだけを知らせ、局面には入れない", ([, data, reason]) => {
      // Arrange
      const room = lobbyRoom();
      const terminal = synced(room);

      // Act
      terminal.received(data);

      // Assert
      expect(terminal.problems).toEqual([{ kind: "protocol", error: reason }]);
      expect(terminal.changes).toHaveLength(2);
      expect(terminal.store.get(atoms.snapshot)).toEqual(room.core.view());
    });

    it("2 回目からは知らせず、そのあとの決まった形のメッセージはふつうに受ける", () => {
      // Arrange
      const room = lobbyRoom();
      const terminal = synced(room);
      terminal.received("{oops");
      room.go({ kind: "addTeam" });

      // Act
      terminal.received(JSON.stringify({ type: "unknown" }));
      terminal.deliver(room.core.snapshot());

      // Assert
      expect(terminal.problems).toEqual([{ kind: "protocol", error: "server message is not JSON" }]);
      expect(terminal.store.get(atoms.snapshot)).toEqual(room.core.view());
    });

    it("決まった形でないメッセージでも、何か届いたので返事待ちの時計は外す", () => {
      // Arrange
      const terminal = synced(lobbyRoom());
      terminal.beat();

      // Act
      terminal.received("{oops");
      terminal.timers.advance(5000);

      // Assert
      expect(terminal.socket.reconnects).toBe(0);
    });
  });

  describe("切れたことに気づく", () => {
    it("ネットワークが戻ったら、つなぎ直して局面を取り直す", () => {
      // Arrange
      const terminal = synced(lobbyRoom());

      // Act
      terminal.online();

      // Assert
      expect(terminal.store.get(atoms.connection)).toBe("reconnecting");
      expect(terminal.socket.reconnects).toBe(1);
    });

    it("最初の局面が届く前は、つなぎ直さない（最初の接続は PartySocket に任せる）", () => {
      // Arrange
      const terminal = link();
      terminal.opened();

      // Act
      terminal.online();

      // Assert
      expect(terminal.store.get(atoms.connection)).toBe("syncing");
      expect(terminal.socket.reconnects).toBe(0);
    });

    it("断られたあとは、つなぎ直さない", () => {
      // Arrange
      const terminal = synced(lobbyRoom());
      terminal.closed(CLOSE_REFUSED);

      // Act
      terminal.online();

      // Assert
      expect(terminal.store.get(atoms.connection)).toBe("refused");
      expect(terminal.socket.reconnects).toBe(0);
    });

    it.for([
      [5001, 1],
      [5000, 0],
    ] as const)("裏に回っていた長さが %i ミリ秒なら、戻ったときにつなぎ直す回数は %i", ([away, reconnects]) => {
      // Arrange
      const terminal = synced(lobbyRoom());
      terminal.hidden(10_000);

      // Act
      terminal.shown(10_000 + away);

      // Assert
      expect(terminal.socket.reconnects).toBe(reconnects);
    });

    it("隠していないのに出た（最初の表示）ときは、つなぎ直さない", () => {
      // Arrange
      const terminal = synced(lobbyRoom());

      // Act
      terminal.shown(1_000_000);

      // Assert
      expect(terminal.socket.reconnects).toBe(0);
    });
  });

  describe("返事を見張る", () => {
    it("ping を送り、4秒たっても何も届かなければつなぎ直す", () => {
      // Arrange
      const terminal = synced(lobbyRoom());
      terminal.beat();
      terminal.timers.advance(3999);
      const before = terminal.socket.reconnects;

      // Act
      terminal.timers.advance(1);

      // Assert
      expect(terminal.socket.sent).toEqual(["ping"]);
      expect(before).toBe(0);
      expect(terminal.socket.reconnects).toBe(1);
      expect(terminal.store.get(atoms.connection)).toBe("reconnecting");
    });

    it("ping の返事（pong）が届いたら、つなぎ直さない", () => {
      // Arrange
      const terminal = synced(lobbyRoom());
      terminal.beat();
      terminal.timers.advance(3000);

      // Act
      terminal.received("pong");
      terminal.timers.advance(60_000);

      // Assert
      expect(terminal.socket.reconnects).toBe(0);
    });

    it("見張りは1つだけ掛ける（続けて ping を送っても、最初の ping から4秒で1回つなぎ直す）", () => {
      // Arrange
      const terminal = synced(lobbyRoom());
      terminal.beat();
      terminal.timers.advance(2000);
      terminal.beat();

      // Act
      terminal.timers.advance(2000);

      // Assert
      expect(terminal.socket.reconnects).toBe(1);
    });

    it("置いたチップの返事が来ないまま4秒たったら、つなぎ直す", () => {
      // Arrange
      const terminal = synced(bettingRoom());
      terminal.store.set(atoms.placeBet, "a-summer");

      // Act
      terminal.timers.advance(4000);

      // Assert
      expect(terminal.socket.reconnects).toBe(1);
    });

    it("返事を待っているあいだに別のものが届いても、まだ待つものがあれば見張り直す", () => {
      // Arrange
      const room = bettingRoom();
      const terminal = synced(room);
      terminal.store.set(atoms.placeBet, "a-summer");
      terminal.timers.advance(3000);

      // Act
      terminal.received("pong");
      terminal.timers.advance(3999);
      const before = terminal.socket.reconnects;
      terminal.timers.advance(1);

      // Assert
      expect(before).toBe(0);
      expect(terminal.socket.reconnects).toBe(1);
    });

    it("司会者の操作の返事が来ないまま4秒たったら、つなぎ直す", () => {
      // Arrange
      const terminal = synced(lobbyRoom());
      terminal.store.set(atoms.requestAdmin, { kind: "startGame" });
      terminal.store.set(atoms.admin, { kind: "startGame" });

      // Act
      terminal.timers.advance(4000);

      // Assert
      expect(terminal.store.get(atoms.adminBusy)).toBe(true);
      expect(terminal.socket.reconnects).toBe(1);
    });

    it("チームの変更の返事が来ないまま4秒たったら、つなぎ直す（返事を待たずに見せるので、知らせなく切れていたら気づく）", () => {
      // Arrange
      const terminal = synced(lobbyRoom());
      terminal.store.set(atoms.updateMember, { teamId: "t3" });

      // Act
      terminal.timers.advance(4000);

      // Assert
      expect(terminal.store.get(atoms.awaitingReply)).toBe(true);
      expect(terminal.socket.reconnects).toBe(1);
    });

    it("司会者モードのオンの返事が来ないまま4秒たったら、つなぎ直す", () => {
      // Arrange: ボブはまだ司会者でない
      const room = lobbyRoom();
      const terminal = synced(room, room.bob);
      terminal.store.set(atoms.setHostMode, true);

      // Act
      terminal.timers.advance(4000);

      // Assert
      expect(terminal.store.get(atoms.awaitingReply)).toBe(true);
      expect(terminal.socket.reconnects).toBe(1);
    });

    it("返事を待っているあいだに切れた知らせが来たら、4秒たってもつなぎ直しを重ねない（PartySocket に任せる）", () => {
      // Arrange
      const terminal = synced(lobbyRoom());
      terminal.store.set(atoms.updateMember, { teamId: "t3" });

      // Act
      terminal.closed(RECONNECT_CODE);
      terminal.timers.advance(4000);

      // Assert
      expect(terminal.store.get(atoms.connection)).toBe("reconnecting");
      expect(terminal.socket.reconnects).toBe(0);
    });

    it("返事が届いて待つものがなくなったら、見張りを外す", () => {
      // Arrange
      const room = bettingRoom();
      const terminal = synced(room);
      terminal.store.set(atoms.placeBet, "a-summer");
      const [sent] = terminal.socket.sent;
      for (const { message } of room.core.handle(room.alice, JSON.parse(sent!))) terminal.deliver(message);

      // Act
      terminal.timers.advance(60_000);

      // Assert
      expect(terminal.store.get(atoms.pendingOps)).toEqual([]);
      expect(terminal.socket.reconnects).toBe(0);
    });

    it("やめたら、見張りを外し、そのあとの操作も見張らない", () => {
      // Arrange
      const terminal = synced(bettingRoom());
      terminal.store.set(atoms.placeBet, "a-summer");

      // Act
      terminal.stop();
      terminal.store.set(atoms.placeBet, "a-tears");
      terminal.timers.advance(60_000);

      // Assert
      expect(terminal.socket.reconnects).toBe(0);
    });

    it("やめたあとに返事を待ち始めても、見張らない", () => {
      // Arrange
      const terminal = synced(bettingRoom());

      // Act
      terminal.stop();
      terminal.store.set(atoms.placeBet, "a-summer");
      terminal.timers.advance(60_000);

      // Assert
      expect(terminal.socket.reconnects).toBe(0);
    });
  });
});

describe("差分と賭けの知らせ", () => {
  /** 番号 5 の局面を持っている端末。 */
  function numbered(frame?: (fire: () => void) => void) {
    const room = bettingRoom();
    const terminal = link(room.alice, frame);
    terminal.opened();
    terminal.deliver(room.core.data());
    const first = room.core.snapshot();
    if (first.type !== "room.snapshot") throw new Error(first.type);
    terminal.deliver({ ...first, rev: 5 });
    return { room, terminal, first };
  }

  it("持っている局面の番号からの差分は、局面に入れる（つなぎ直さない）", () => {
    // Arrange
    const { terminal, first } = numbered();

    // Act
    terminal.deliver({
      type: "room.patch",
      serverNow: first.serverNow,
      base: 5,
      rev: 6,
      view: { version: first.view.version + 1 },
    });

    // Assert
    expect(terminal.store.get(atoms.snapshot)).toEqual({ ...first.view, version: first.view.version + 1 });
    expect(terminal.socket.reconnects).toBe(0);
  });

  it("持っている局面の続きでない差分は入れず、つなぎ直して局面を取り直す", () => {
    // Arrange
    const { terminal, first } = numbered();

    // Act
    terminal.deliver({
      type: "room.patch",
      serverNow: first.serverNow,
      base: 4,
      rev: 6,
      view: { version: first.view.version + 1 },
    });

    // Assert
    expect(terminal.store.get(atoms.snapshot)).toEqual(first.view);
    expect(terminal.socket.reconnects).toBe(1);
  });

  it("賭けの知らせは、次のフレームでまとめて入れる", () => {
    // Arrange
    const frames: (() => void)[] = [];
    const { room, terminal } = numbered((fire) => {
      frames.push(fire);
    });
    const before = terminal.store.get(atoms.snapshot);
    const applied = [
      ...room.core.handle(room.bob, place("b:1", "a-summer", 10)),
      ...room.core.handle(room.bob, place("b:2", "a-summer", 10)),
    ].filter((out) => out.message.type === "bet.applied");

    // Act
    for (const out of applied) terminal.deliver(out.message);
    const waiting = terminal.store.get(atoms.snapshot);
    const requested = frames.length;
    for (const fire of frames.splice(0)) fire();

    // Assert
    expect(applied).toHaveLength(2);
    expect(requested).toBe(1);
    expect(waiting).toBe(before);
    expect(terminal.store.get(atoms.snapshot)).not.toBe(before);
    expect(frames).toEqual([]);
  });

  it("賭けの知らせを待っているあいだに局面が届いたら、先に賭けを入れる", () => {
    // Arrange
    const frames: (() => void)[] = [];
    const { room, terminal, first } = numbered((fire) => {
      frames.push(fire);
    });
    const applied = room.core
      .handle(room.bob, place("b:1", "a-summer", 10))
      .find((out) => out.message.type === "bet.applied");

    // Act
    terminal.deliver(applied!.message);
    terminal.deliver({
      type: "room.patch",
      serverNow: first.serverNow,
      base: 5,
      rev: 6,
      view: { version: first.view.version + 1 },
    });
    const patched = terminal.store.get(atoms.snapshot);
    for (const fire of frames.splice(0)) fire();

    // Assert
    expect(patched).not.toEqual({ ...first.view, version: first.view.version + 1 });
    expect(patched?.version).toBe(first.view.version + 1);
    expect(terminal.store.get(atoms.snapshot)).toBe(patched);
  });

  it("賭けの知らせが1通でも、次のフレームを頼んで入れる", () => {
    // Arrange
    const frames: (() => void)[] = [];
    const { room, terminal } = numbered((fire) => {
      frames.push(fire);
    });
    const before = terminal.store.get(atoms.snapshot);
    const applied = room.core
      .handle(room.bob, place("b:1", "a-summer", 10))
      .find((out) => out.message.type === "bet.applied");

    // Act
    terminal.deliver(applied!.message);
    const requested = frames.length;
    for (const fire of frames.splice(0)) fire();

    // Assert
    expect(requested).toBe(1);
    expect(terminal.store.get(atoms.snapshot)).not.toBe(before);
  });
});
