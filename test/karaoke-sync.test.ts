/**
 * 歌唱中の同期（F24〜F28、例外53〜56、59〜62）。本物の RoomCore に司会者の操作とアラームを渡し、配った局面（view.sync）、
 * 入れるアラームの時刻、保存から戻したあとの局面だけを確かめる。時計は偽物（test/fakes.ts）。
 *
 * 曲A1（test/datasets.ts）のタイムライン: 長さ 30 秒。3 秒に「夏」と「自転車」、12 秒にもう一度「夏」。
 * 正解は「夏」×2.2 と「自転車」×14、「涙」×4.2 は外れ。
 */
import { describe, expect, it } from "vite-plus/test";
import type { RoomCore } from "../src/server/room/service/room-core";
import type { Outgoing } from "../src/server/room/usecase/commands";
import type { RoomView, ServerMessage } from "../src/shared/protocol";
import { GLOW_LEAD_MS, GLOW_MS, MANUAL_GLOW_LIMIT, SYNC_STEPS } from "../src/shared/rules";
import { bettingRoom, lock, lockedRoom, place, restoreFrom, startedRoom, stored, types } from "./fixtures";
import type { SeatBet } from "./fixtures";
import { covers } from "./requirements";

type Snapshot = Extract<ServerMessage, { type: "room.snapshot" }>;
type Singing = ReturnType<typeof singing>;

/** 曲A1 の出現（曲の頭からのミリ秒）。 */
const FIRST = 3000;
const SECOND = 12_000;
const DURATION = 30_000;

const coinsOf = (view: RoomView) => Object.fromEntries(view.teams.map((t) => [t.id, t.coins]));
const syncOf = (core: RoomCore) => core.view().sync!;
const glowsOf = (core: RoomCore) => syncOf(core).glows;
/** 全員に配った局面。 */
const sharedSnapshots = (out: readonly Outgoing[]) =>
  out
    .filter((each) => each.to === "all" && each.message.type === "room.snapshot")
    .map((each) => each.message as Snapshot);

/** `bets` を置いて締め、同期を始めたところ（曲A1）。`t0` は同期開始を押した時刻（曲の0秒）。 */
function singing(bets: readonly SeatBet[] = []) {
  const room = lockedRoom(bets);
  const t0 = room.clock.now;
  const started = room.go({ kind: "syncStart" });
  /** 曲の0秒から `ms` たった時刻にする。 */
  const at = (ms: number) => {
    room.clock.now = t0 + ms;
  };
  /** 入れてあるアラームの時刻まで進めて、アラームを鳴らす。 */
  const ring = () => {
    room.clock.now = room.core.alarmAt()!;
    return room.core.deadline();
  };
  return { ...room, t0, started, at, ring };
}

/** 曲の終わりまで、アラームを鳴らし続ける。 */
function singToEnd(room: Singing): void {
  while (room.core.alarmAt() !== null) room.ring();
}

describe("同期開始（F24）", () => {
  it("押した時刻（サーバーの時計）を曲の0秒にして、補正 0 とともに全員に配る", covers("F24"), () => {
    // Arrange
    const room = lockedRoom();
    const pressedAt = room.clock.now;

    // Act
    const out = room.go({ kind: "syncStart" });

    // Assert
    expect(out).toEqual([
      { to: "all", message: expect.objectContaining({ type: "room.snapshot", serverNow: pressedAt }) },
      { to: { memberId: room.alice }, message: { type: "admin.accepted" } },
    ]);
    expect(sharedSnapshots(out)[0]!.view).toMatchObject({
      phase: "locked",
      sync: { startedAt: pressedAt, offsetMs: 0, durationMs: DURATION, ended: false, glows: [] },
    });
  });

  it("次に歌われる出現が光り始める時刻（出現の2秒前）にアラームを掛ける", covers("F24", "F26"), () => {
    // Act
    const { core, t0 } = singing();

    // Assert
    expect(core.alarmAt()).toBe(t0 + FIRST - 2000);
  });

  it.for([
    { name: "締める前（受付中）", arrange: () => bettingRoom() },
    { name: "もう始めている", arrange: () => singing() },
    { name: "同期を終えたあと", arrange: () => ended() },
  ])("同期は、締めたあとに1回だけ始められる: $name は断る", covers("F24"), ({ arrange }) => {
    // Arrange
    const room = arrange();
    const before = room.core.view().sync;

    // Act
    const out = room.go({ kind: "syncStart" });

    // Assert
    expect(types(out)).toEqual(["admin.rejected"]);
    expect(room.core.view().sync).toEqual(before);
  });

  it("司会者でない人は始められない", covers("F24"), () => {
    // Arrange
    const room = lockedRoom();

    // Act
    const out = room.go({ kind: "syncStart" }, room.bob);

    // Assert
    expect(out).toEqual([
      { to: { memberId: room.bob }, message: expect.objectContaining({ type: "admin.rejected", reason: "notHost" }) },
    ]);
    expect(room.core.view().sync).toBeNull();
  });

  it("タイムラインのない曲でも始められ、曲の長さは null で、アラームは掛けない", covers("F24", "例外56"), () => {
    // Arrange: 曲A2 はタイムラインを持たない
    const room = startedRoom();
    room.go({ kind: "showTitle", songId: "a2" });
    room.go({ kind: "betStart" });
    lock(room);
    const pressedAt = room.clock.now;

    // Act
    room.go({ kind: "syncStart" });

    // Assert
    expect(room.core.view().sync).toEqual({
      startedAt: pressedAt,
      offsetMs: 0,
      durationMs: null,
      ended: false,
      glows: [],
    });
    expect(room.core.alarmAt()).toBeNull();
  });
});

/** 受付中のルーム（曲A1）。 */
/** 同期を始めてすぐ終えたところ。 */
function ended() {
  const room = singing();
  room.go({ kind: "syncEnd" });
  return room;
}

describe("歌唱中の発光（F26）", () => {
  it("光り始める時刻の 1ms 前のアラームでは、何も配らず何も光らせない", covers("F26"), () => {
    // Arrange
    const room = singing();
    room.at(FIRST - 2000 - 1);

    // Act
    const out = room.core.deadline();

    // Assert
    expect(out).toEqual([]);
    expect(glowsOf(room.core)).toEqual([]);
  });

  it("出現の時刻に合わせて、同じ時刻の出現をまとめて全員に配る。いちばん明るい時刻は出現の時刻", covers("F26"), () => {
    // Arrange
    const room = singing();

    // Act
    const out = room.ring();

    // Assert
    expect(room.clock.now).toBe(room.t0 + FIRST - 2000);
    expect(sharedSnapshots(out).map((each) => each.view.sync!.glows)).toEqual([
      [
        { id: "o0", wordId: "a-summer", at: room.t0 + FIRST },
        { id: "o1", wordId: "a-bike", at: room.t0 + FIRST },
      ],
    ]);
  });

  it("光らせ始めるのは出現の2秒前で、そこから標準 6秒の幅のうちに出現の時刻が入る", covers("F26", "例外53"), () => {
    // Arrange
    const room = singing();

    // Act
    room.ring();
    const [first] = glowsOf(room.core);

    // Assert
    expect(GLOW_MS).toBe(6000);
    expect(first!.at - room.clock.now).toBe(GLOW_LEAD_MS);
    expect(first!.at - room.clock.now).toBe(2000);
    expect(first!.at).toBeLessThan(room.clock.now + GLOW_MS);
  });

  it("同じワードがまた歌われたら、もう一度光らせる。前に光った分（的中済みのもと）は残す", covers("F26"), () => {
    // Arrange
    const room = singing();
    room.ring();

    // Act
    const out = room.ring();

    // Assert
    expect(room.clock.now).toBe(room.t0 + SECOND - 2000);
    expect(sharedSnapshots(out)[0]!.view.sync!.glows).toEqual([
      { id: "o0", wordId: "a-summer", at: room.t0 + FIRST },
      { id: "o1", wordId: "a-bike", at: room.t0 + FIRST },
      { id: "o2", wordId: "a-summer", at: room.t0 + SECOND },
    ]);
  });

  it("光らせても、コインも賭けも動かさず、答えも配らない", covers("F26", "例外62"), () => {
    // Arrange
    const room = singing([
      ["alice", "op1", "a-summer", 100],
      ["bob", "op2", "a-tears", 50],
    ]);
    const before = room.core.view();

    // Act
    singToEnd(room);
    const after = room.core.view();

    // Assert
    expect(coinsOf(after)).toEqual(coinsOf(before));
    expect(coinsOf(after)).toEqual({ t1: 900, t2: 950, t3: 1000 });
    expect(after.bets).toEqual(before.bets);
    expect(after).toMatchObject({ phase: "locked", answers: null });
  });

  it("ワードごとの出現の回数は、光らせた数がタイムラインの出現の数になる", covers("F23", "F26"), () => {
    // Arrange
    const room = singing();

    // Act
    singToEnd(room);
    const counts = Object.groupBy(glowsOf(room.core), (glow) => glow.wordId);

    // Assert: 曲A1 は「夏」が2回、「自転車」が1回、「涙」は歌われない
    expect(Object.fromEntries(Object.entries(counts).map(([wordId, glows]) => [wordId, glows!.length]))).toEqual({
      "a-summer": 2,
      "a-bike": 1,
    });
  });

  it("発光の ID はどれも違い、局面を配り直しても変わらない", covers("例外58"), () => {
    // Arrange
    const room = singing();
    room.ring();
    room.go({ kind: "manualGlow", wordId: "a-tears" });
    room.go({ kind: "manualGlow", wordId: "a-tears" });
    room.ring();
    const ids = glowsOf(room.core).map((glow) => glow.id);

    // Act: つなぎ直した端末に送る局面
    const again = room.core.snapshot() as Snapshot;

    // Assert
    expect(new Set(ids).size).toBe(5);
    expect(again.view.sync!.glows.map((glow) => glow.id)).toEqual(ids);
  });
});

describe("補正（F25）", () => {
  it.for(SYNC_STEPS.map((deltaMs) => ({ deltaMs })))(
    "補正 $deltaMs ms は全員に配り、このあとの発光の時刻をその分だけずらす（正なら早める）",
    covers("F25", "例外53"),
    ({ deltaMs }) => {
      // Arrange
      const room = singing();

      // Act
      const out = room.go({ kind: "syncAdjust", deltaMs });
      singToEnd(room);

      // Assert
      expect(sharedSnapshots(out).map((each) => each.view.sync!.offsetMs)).toEqual([deltaMs]);
      expect(glowsOf(room.core)).toEqual([
        { id: "o0", wordId: "a-summer", at: room.t0 + FIRST - deltaMs },
        { id: "o1", wordId: "a-bike", at: room.t0 + FIRST - deltaMs },
        { id: "o2", wordId: "a-summer", at: room.t0 + SECOND - deltaMs },
      ]);
    },
  );

  it("選べる補正は ±1秒と ±5秒", covers("F25"), () => {
    // Act
    const steps = SYNC_STEPS.toSorted((a, b) => a - b);

    // Assert
    expect(steps).toEqual([-5000, -1000, 1000, 5000]);
  });

  it.for([
    { deltaMs: -5000, alarm: FIRST - 2000 + 5000 },
    { deltaMs: -1000, alarm: FIRST - 2000 + 1000 },
    // 進める補正で、最初の出現の光り始めがもう来ている。すぐ光らせて、次の出現に掛ける
    { deltaMs: 1000, alarm: SECOND - 2000 - 1000 },
    { deltaMs: 5000, alarm: SECOND - 2000 - 5000 },
  ] as const)(
    "補正 $deltaMs ms で、まだ知らせていない出現のアラームを掛け直す",
    covers("F25"),
    ({ deltaMs, alarm }) => {
      // Arrange
      const room = singing();

      // Act
      room.go({ kind: "syncAdjust", deltaMs });

      // Assert
      expect(room.core.alarmAt()).toBe(room.t0 + alarm);
    },
  );

  it("補正は重ねて効き、リセットで 0 に戻して全員に配る", covers("F25"), () => {
    // Arrange
    const room = singing();
    room.go({ kind: "syncAdjust", deltaMs: -5000 });
    room.go({ kind: "syncAdjust", deltaMs: -1000 });
    const adjusted = { offsetMs: syncOf(room.core).offsetMs, alarmAt: room.core.alarmAt() };

    // Act
    const out = room.go({ kind: "syncReset" });

    // Assert
    expect(adjusted).toEqual({ offsetMs: -6000, alarmAt: room.t0 + FIRST - 2000 + 6000 });
    expect(sharedSnapshots(out).map((each) => each.view.sync!.offsetMs)).toEqual([0]);
    expect(room.core.alarmAt()).toBe(room.t0 + FIRST - 2000);
  });

  it(
    "戻す補正をしても、もう光らせた出現は取り消さず、同じ出現をもう一度光らせない",
    covers("F25", "例外53", "例外58"),
    () => {
      // Arrange: 最初の2つを光らせたあと、5秒戻す（その2つの時刻がもう一度来る）
      const room = singing();
      room.ring();
      const shown = glowsOf(room.core);

      // Act
      room.go({ kind: "syncAdjust", deltaMs: -5000 });
      const afterAdjust = glowsOf(room.core);
      singToEnd(room);

      // Assert
      expect(afterAdjust).toEqual(shown);
      expect(glowsOf(room.core)).toEqual([...shown, { id: "o2", wordId: "a-summer", at: room.t0 + SECOND + 5000 }]);
    },
  );

  it("会場のカラオケのイントロが7秒長ければ、-5秒、-1秒、-1秒の補正で合わせられる", covers("例外54"), () => {
    // Arrange
    const room = singing();

    // Act
    room.go({ kind: "syncAdjust", deltaMs: -5000 });
    room.go({ kind: "syncAdjust", deltaMs: -1000 });
    room.go({ kind: "syncAdjust", deltaMs: -1000 });
    room.ring();

    // Assert
    expect(syncOf(room.core).offsetMs).toBe(-7000);
    expect(room.clock.now).toBe(room.t0 + FIRST + 7000 - 2000);
    expect(glowsOf(room.core).map((glow) => glow.at)).toEqual([room.t0 + FIRST + 7000, room.t0 + FIRST + 7000]);
  });

  it.for([
    { name: "同期を始めていない補正", arrange: () => lockedRoom(), action: { kind: "syncAdjust", deltaMs: 1000 } },
    { name: "同期を始めていないリセット", arrange: () => lockedRoom(), action: { kind: "syncReset" } },
    { name: "補正が 0 のときのリセット", arrange: () => singing(), action: { kind: "syncReset" } },
    { name: "同期を終えたあとの補正", arrange: () => ended(), action: { kind: "syncAdjust", deltaMs: 1000 } },
  ] as const)("$name は断り、何も変えない", covers("F25"), ({ arrange, action }) => {
    // Arrange
    const room = arrange();
    const before = room.core.view().sync;

    // Act
    const out = room.go(action);

    // Assert
    expect(types(out)).toEqual(["admin.rejected"]);
    expect(room.core.view().sync).toEqual(before);
  });
});

describe("手動発光（F27）", () => {
  it("司会者が指定したワードを、いまの時刻で光らせて全員に配る", covers("F27", "例外56"), () => {
    // Arrange: 「涙」はタイムラインに出現がない
    const room = singing();
    room.at(500);

    // Act
    const out = room.go({ kind: "manualGlow", wordId: "a-tears" });

    // Assert
    expect(sharedSnapshots(out).map((each) => each.view.sync!.glows)).toEqual([
      [{ id: expect.any(String), wordId: "a-tears", at: room.t0 + 500 }],
    ]);
    expect(types(out)).toEqual(["room.snapshot", "admin.accepted"]);
  });

  it("手動で光らせても、出現のアラームと、このあとの出現の発光は変わらない", covers("F27"), () => {
    // Arrange
    const room = singing();
    room.at(500);

    // Act
    room.go({ kind: "manualGlow", wordId: "a-tears" });
    const alarmAt = room.core.alarmAt();
    singToEnd(room);

    // Assert
    expect(alarmAt).toBe(room.t0 + FIRST - 2000);
    expect(glowsOf(room.core).map(({ wordId, at }) => ({ wordId, at }))).toEqual([
      { wordId: "a-tears", at: room.t0 + 500 },
      { wordId: "a-summer", at: room.t0 + FIRST },
      { wordId: "a-bike", at: room.t0 + FIRST },
      { wordId: "a-summer", at: room.t0 + SECOND },
    ]);
  });

  it("外れのワードを手動で光らせても、開示の正解と払い戻しは変わらない", covers("F27", "例外56", "例外62"), () => {
    // Arrange: アリスは外れの「涙」、ボブは正解の「夏」（×2.2）に 100 ずつ
    const room = singing([
      ["alice", "op1", "a-tears", 100],
      ["bob", "op2", "a-summer", 100],
    ]);
    room.go({ kind: "manualGlow", wordId: "a-tears" });
    const beforeReveal = coinsOf(room.core.view());

    // Act
    room.go({ kind: "reveal" });

    // Assert
    expect(beforeReveal).toEqual({ t1: 900, t2: 900, t3: 1000 });
    expect(room.core.view().answers).toEqual(["a-summer", "a-bike"]);
    expect(coinsOf(room.core.view())).toEqual({ t1: 900, t2: 1120, t3: 1000 });
  });

  it.for([
    { name: "盤面にないワード", wordId: "a-sky" },
    { name: "ワード表にないワード", wordId: "nothing" },
  ])("$name は光らせない", covers("F27"), ({ wordId }) => {
    // Arrange
    const room = singing();

    // Act
    const out = room.go({ kind: "manualGlow", wordId });

    // Assert
    expect(types(out)).toEqual(["admin.rejected"]);
    expect(glowsOf(room.core)).toEqual([]);
  });

  it("司会者でない人は光らせられない", covers("F27"), () => {
    // Arrange
    const room = singing();

    // Act
    const out = room.go({ kind: "manualGlow", wordId: "a-tears" }, room.bob);

    // Assert
    expect(types(out)).toEqual(["admin.rejected"]);
    expect(glowsOf(room.core)).toEqual([]);
  });
});

describe("同期の終了（F28）", () => {
  it("同期を終えると、残りの予定（アラーム）を消し、時間がたっても残りの出現を光らせない", covers("F28"), () => {
    // Arrange: 最初の2つを光らせた
    const room = singing();
    room.ring();
    const shown = glowsOf(room.core);

    // Act
    const out = room.go({ kind: "syncEnd" });
    const alarmAt = room.core.alarmAt();
    room.at(DURATION + 1000);
    const later = room.core.deadline();

    // Assert
    expect(sharedSnapshots(out).map((each) => each.view.sync!.ended)).toEqual([true]);
    expect(alarmAt).toBeNull();
    expect(later).toEqual([]);
    expect(glowsOf(room.core)).toEqual(shown);
  });

  it("曲の長さを過ぎたら、サーバーが同期を終えて全員に配る", covers("F28"), () => {
    // Arrange: 出現を全部光らせた。残るアラームは曲の終わり
    const room = singing();
    room.ring();
    room.ring();

    // Act
    const out = room.ring();

    // Assert
    expect(room.clock.now).toBe(room.t0 + DURATION);
    expect(sharedSnapshots(out).map((each) => each.view.sync!.ended)).toEqual([true]);
    expect(room.core.alarmAt()).toBeNull();
  });

  it("カラオケを途中で止めたら、同期を終えて手動発光で続けられる", covers("F28", "例外55"), () => {
    // Arrange
    const room = singing();
    room.go({ kind: "syncEnd" });
    room.at(40_000);

    // Act
    const out = room.go({ kind: "manualGlow", wordId: "a-summer" });

    // Assert
    expect(types(out)).toEqual(["room.snapshot", "admin.accepted"]);
    expect(syncOf(room.core)).toMatchObject({
      ended: true,
      glows: [{ wordId: "a-summer", at: room.t0 + 40_000 }],
    });
  });

  it("カラオケを途中で止めて歌い直すなら、戻す補正で位置を合わせられる", covers("例外55"), () => {
    // Arrange: 最初の2つが光ったあと、カラオケを 5 秒止めた
    const room = singing();
    room.ring();

    // Act
    room.go({ kind: "syncAdjust", deltaMs: -5000 });

    // Assert
    expect(room.core.alarmAt()).toBe(room.t0 + SECOND + 5000 - 2000);
  });

  it("終えた同期は、もう一度終えられない", covers("F28"), () => {
    // Arrange
    const room = ended();

    // Act
    const out = room.go({ kind: "syncEnd" });

    // Assert
    expect(types(out)).toEqual(["admin.rejected"]);
  });

  it("歌唱中に答えを開示すると、残りの予定を消す。光った記録は開示のあとも残す", covers("F28"), () => {
    // Arrange
    const room = singing();
    room.ring();
    room.at(FIRST);
    const shown = glowsOf(room.core);

    // Act
    room.go({ kind: "reveal" });
    const alarmAt = room.core.alarmAt();
    room.at(DURATION + 1000);
    const later = room.core.deadline();

    // Assert
    expect(alarmAt).toBeNull();
    expect(later).toEqual([]);
    expect(room.core.view()).toMatchObject({ phase: "revealed", sync: { ended: true, glows: shown } });
  });

  it.for([
    { name: "中断", action: { kind: "abort" }, phase: "titleShown" },
    { name: "開示のあとの次の曲名", action: { kind: "nextSong", songId: "a2" }, phase: "titleShown" },
  ] as const)("$name で、同期と発光の記録を消す", covers("F28"), ({ action, phase }) => {
    // Arrange
    const room = singing([["alice", "op1", "a-summer", 100]]);
    room.ring();
    if (action.kind === "nextSong") room.go({ kind: "reveal" });

    // Act
    room.go(action);

    // Assert
    expect(room.core.view()).toMatchObject({ phase, sync: null });
    expect(room.core.alarmAt()).toBeNull();
  });

  it("歌唱中に中断すると、賭けを全部戻す", covers("F28"), () => {
    // Arrange
    const room = singing([["alice", "op1", "a-summer", 100]]);
    room.ring();

    // Act
    room.go({ kind: "abort" });

    // Assert
    expect(coinsOf(room.core.view())).toEqual({ t1: 1000, t2: 1000, t3: 1000 });
    expect(room.core.view().bets).toEqual([]);
  });
});

describe("歌唱中にサーバーが再起動した（例外59）", () => {
  it("保存には、同期の基準時刻、補正値、知らせた出現が入り、戻すとそのまま戻る", covers("例外59"), () => {
    // Arrange
    const room = singing();
    room.go({ kind: "syncAdjust", deltaMs: -1000 });
    room.ring();
    const before = { sync: syncOf(room.core), alarmAt: room.core.alarmAt() };

    // Act
    const restored = restoreFrom(room, stored(room.core));

    // Assert
    expect(before.sync).toMatchObject({ startedAt: room.t0, offsetMs: -1000 });
    expect(before.sync.glows.map((glow) => glow.id)).toEqual(["o0", "o1"]);
    expect({ sync: syncOf(restored), alarmAt: restored.alarmAt() }).toEqual(before);
    expect(restored.dirty).toBe(false);
  });

  it(
    "休んでいるあいだに過ぎた出現は、戻したときにまとめて光らせたことにし、次のアラームで全員に配る",
    covers("例外59"),
    () => {
      // Arrange: 同期を始めた直後の保存。起きたのは、3つの出現の光り始めを過ぎた 10.5 秒
      const room = singing();
      const saved = stored(room.core);
      room.at(10_500);

      // Act
      const restored = restoreFrom(room, saved);
      const view = restored.view();
      const out = restored.deadline();

      // Assert
      expect(view.sync!.glows).toEqual([
        { id: "o0", wordId: "a-summer", at: room.t0 + FIRST },
        { id: "o1", wordId: "a-bike", at: room.t0 + FIRST },
        { id: "o2", wordId: "a-summer", at: room.t0 + SECOND },
      ]);
      expect(restored.dirty).toBe(true);
      expect(sharedSnapshots(out).map((each) => each.view.sync!.glows)).toEqual([view.sync!.glows]);
    },
  );

  it("戻したら、次の出現にアラームを掛け直す。知らせた出現は光らせ直さない", covers("例外59", "例外58"), () => {
    // Arrange: 最初の2つを光らせたあとの保存。起きたのは 5 秒（次の出現の光り始めは 10 秒）
    const room = singing();
    room.ring();
    const saved = stored(room.core);
    room.at(5000);

    // Act
    const restored = restoreFrom(room, saved);

    // Assert
    expect(restored.alarmAt()).toBe(room.t0 + SECOND - 2000);
    expect(restored.view().sync!.glows.map((glow) => glow.id)).toEqual(["o0", "o1"]);
    expect(restored.deadline()).toEqual([]);
  });

  it("曲の終わりを過ぎてから起きたら、残りを全部光らせたことにして同期を終える", covers("例外59", "F28"), () => {
    // Arrange
    const room = singing();
    const saved = stored(room.core);
    room.at(DURATION + 60_000);

    // Act
    const restored = restoreFrom(room, saved);

    // Assert
    expect(restored.view().sync).toMatchObject({ ended: true });
    expect(restored.view().sync!.glows.map((glow) => glow.id)).toEqual(["o0", "o1", "o2"]);
    expect(restored.alarmAt()).toBeNull();
  });
});

describe("答えと出現の時刻を端末に渡さない（例外60）", () => {
  /** 端末に届くものの全部（データセットの知らせと局面）を文字にしたもの。 */
  const wire = (core: RoomCore) => JSON.stringify([core.data(), core.snapshot()]);

  it("端末に渡すデータセットには、答えもタイムラインも入れない（歌唱中も）", covers("例外60"), () => {
    // Arrange
    const room = singing();
    room.ring();

    // Act
    const data = room.core.data() as Extract<ServerMessage, { type: "room.data" }>;
    const songs = data.datasets.flatMap((dataset) => dataset.songs);

    // Assert
    expect(songs.map((song) => song.answers)).toEqual(songs.map(() => []));
    expect(songs.filter((song) => "timeline" in song)).toEqual([]);
    expect(JSON.stringify(data)).not.toMatch(/timeline|occurrences|atMs/u);
  });

  it.for([
    { name: "受付中", arrange: () => bettingRoom().core },
    { name: "締切", arrange: () => lockedRoom().core },
    { name: "同期を始めた直後", arrange: () => singing().core },
  ])("$name の端末に届くものに、まだ来ていない出現は入らない", covers("例外60"), ({ arrange }) => {
    // Act
    const core = arrange();

    // Assert: 光らせた発光はなく、タイムラインの形（occurrences、atMs）も、次に知らせる位置（next）も出ない
    expect(core.view().sync?.glows ?? []).toEqual([]);
    expect(core.view().answers).toBeNull();
    expect(wire(core)).not.toMatch(/timeline|occurrences|atMs|"next"/u);
  });

  it("出現は時刻が来たものだけを送る。まだ来ていない出現の時刻は、どこにも入らない", covers("例外60", "F26"), () => {
    // Arrange
    const room = singing();

    // Act: 最初の2つ（3秒）だけ時刻が来た
    room.ring();

    // Assert: 12秒の出現はまだ送らない
    expect(glowsOf(room.core).map((glow) => glow.id)).toEqual(["o0", "o1"]);
    expect(wire(room.core)).not.toContain(String(room.t0 + SECOND));
    expect(wire(room.core)).not.toContain(String(SECOND));
  });
});

describe("同期開始を押し忘れた（例外61）", () => {
  it(
    "気づいた時点で押し、進める補正で今の位置に合わせると、次の出現はカラオケの位置どおりに光る",
    covers("例外61", "F24", "F25"),
    () => {
      // Arrange: カラオケが 6 秒進んでから同期開始を押した
      const room = lockedRoom();
      const karaokeStart = room.clock.now;
      room.clock.now = karaokeStart + 6000;
      room.go({ kind: "syncStart" });

      // Act: +5秒と +1秒で、曲の位置を 6 秒にする
      room.go({ kind: "syncAdjust", deltaMs: 5000 });
      room.go({ kind: "syncAdjust", deltaMs: 1000 });
      const alarmAt = room.core.alarmAt();
      lock(room);

      // Assert: 12 秒の「夏」は、カラオケの 12 秒がいちばん明るい時刻
      expect(room.core.view().sync).toMatchObject({ startedAt: karaokeStart + 6000, offsetMs: 6000 });
      expect(alarmAt).toBe(karaokeStart + SECOND - 2000);
      expect(glowsOf(room.core).at(-1)).toEqual({ id: "o2", wordId: "a-summer", at: karaokeStart + SECOND });
    },
  );

  it(
    "押す前に過ぎた出現は、補正で位置を合わせたときにまとめて光らせたことにする（過ぎた時刻のまま）",
    covers("例外61"),
    () => {
      // Arrange
      const room = lockedRoom();
      const karaokeStart = room.clock.now;
      room.clock.now = karaokeStart + 6000;
      room.go({ kind: "syncStart" });
      const beforeAdjust = glowsOf(room.core);

      // Act
      room.go({ kind: "syncAdjust", deltaMs: 5000 });

      // Assert: 3 秒の2つは、もう過ぎた時刻（カラオケの 4 秒 = 補正 +5 秒での 3 秒）で入る
      expect(beforeAdjust).toEqual([]);
      expect(glowsOf(room.core)).toEqual([
        { id: "o0", wordId: "a-summer", at: karaokeStart + 6000 + FIRST - 5000 },
        { id: "o1", wordId: "a-bike", at: karaokeStart + 6000 + FIRST - 5000 },
      ]);
    },
  );

  it("過ぎた出現は、手動発光でも補える", covers("例外61", "F27"), () => {
    // Arrange: 補正する前
    const room = lockedRoom();
    room.clock.now += 6000;
    room.go({ kind: "syncStart" });

    // Act
    room.go({ kind: "manualGlow", wordId: "a-summer" });

    // Assert
    expect(glowsOf(room.core)).toEqual([{ id: expect.any(String), wordId: "a-summer", at: room.clock.now }]);
  });
});

describe("光ったワードと開示の正解が食い違った（例外62）", () => {
  const BETS: readonly SeatBet[] = [
    ["alice", "op1", "a-tears", 100],
    ["bob", "op2", "a-summer", 100],
    ["bob", "op3", "a-bike", 10],
  ];

  /** 同期を使わずに開示したときの残高と答え。 */
  function plain() {
    const room = lockedRoom(BETS);
    room.go({ kind: "reveal" });
    return { coins: coinsOf(room.core.view()), answers: room.core.view().answers };
  }

  it.for<{ name: string; sing: (room: Singing) => void }>([
    {
      name: "正解が1つも光らないうちに開示した",
      sing: () => {
        // 何も光らせない
      },
    },
    {
      name: "外れのワードだけを手動で光らせた",
      sing: (room) => {
        room.go({ kind: "manualGlow", wordId: "a-tears" });
        room.go({ kind: "syncEnd" });
      },
    },
    { name: "曲の終わりまで全部光らせた", sing: (room) => singToEnd(room) },
    {
      name: "補正で時刻をずらした",
      sing: (room) => {
        room.go({ kind: "syncAdjust", deltaMs: -5000 });
        room.ring();
      },
    },
  ])("払い戻しは開示の正解だけで決まる: $name", covers("例外62", "例外56"), ({ sing }) => {
    // Arrange
    const room = singing(BETS);
    sing(room);

    // Act
    room.go({ kind: "reveal" });

    // Assert: 「夏」100 × 2.2 = 220、「自転車」10 × 14 = 140。「涙」は戻らない
    expect(coinsOf(room.core.view())).toEqual({ t1: 900, t2: 1000 - 110 + 220 + 140, t3: 1000 });
    expect({ coins: coinsOf(room.core.view()), answers: room.core.view().answers }).toEqual(plain());
  });

  it("開示を取り消して締切に戻っても、光った記録は残り、払い戻す前の残高に戻る", covers("例外62"), () => {
    // Arrange
    const room = singing(BETS);
    room.ring();
    room.at(FIRST);
    const shown = glowsOf(room.core);
    room.go({ kind: "reveal" });

    // Act
    room.go({ kind: "undo" });

    // Assert
    expect(room.core.view()).toMatchObject({ phase: "locked", answers: null, sync: { glows: shown } });
    expect(coinsOf(room.core.view())).toEqual({ t1: 900, t2: 890, t3: 1000 });
  });

  it("歌の途中で開示して取り消したら、同期を開示の前に戻し、残りの出現も光らせる", covers("例外62", "F26"), () => {
    // Arrange: 1回目の出現が歌われたあと、開示してすぐ取り消す
    const room = singing(BETS);
    room.ring();
    room.at(FIRST);
    const shown = glowsOf(room.core);
    room.go({ kind: "reveal" });
    room.go({ kind: "undo" });

    // Act: 2回目の出現まで進める
    const alarmAt = room.core.alarmAt();
    room.ring();

    // Assert
    expect(alarmAt).toBe(room.t0 + SECOND - GLOW_LEAD_MS);
    expect(syncOf(room.core).ended).toBe(false);
    expect(glowsOf(room.core)).toEqual([
      ...shown,
      expect.objectContaining({ wordId: "a-summer", at: room.t0 + SECOND }),
    ]);
  });
});

describe("開示の時刻にまだ歌われていない出現", () => {
  it("光り始めた2秒のあいだに開示したら、結果に数えず、取り消せばまた光る", covers("F26", "例外62"), () => {
    // Arrange: 1回目の出現が光り始めた（歌われる2秒前）
    const room = singing();
    room.ring();
    const early = glowsOf(room.core);

    // Act
    room.go({ kind: "reveal" });
    const revealed = glowsOf(room.core);
    room.go({ kind: "undo" });
    room.ring();

    // Assert
    expect(early).toHaveLength(2);
    expect(revealed).toEqual([]);
    expect(glowsOf(room.core)).toEqual(early);
  });

  it("補正であとの出現が先に歌われたあとで開示して取り消しても、どの出現も1回だけ光る", covers("F26", "例外58"), () => {
    // Arrange: 1回目の出現（2つ）が光り始めたところで +11秒補正し、2回目の出現が先に歌われた
    const room = singing();
    room.ring();
    for (const deltaMs of [5000, 1000, 5000] as const) room.go({ kind: "syncAdjust", deltaMs });
    const before = glowsOf(room.core).map((glow) => glow.wordId);

    // Act: まだ歌われていない1回目の出現を残したまま開示して、取り消す
    room.go({ kind: "reveal" });
    room.go({ kind: "undo" });
    room.ring();

    // Assert: 1回目の出現（夏と自転車）がまた光り、2回目の出現（夏）は光り直さない
    const after = glowsOf(room.core);

    expect(before).toEqual(["a-summer", "a-bike", "a-summer"]);
    expect(after.map((glow) => glow.wordId).toSorted()).toEqual(["a-bike", "a-summer", "a-summer"]);
    expect(new Set(after.map((glow) => glow.id)).size).toBe(after.length);
  });
});

describe("手動発光の上限", () => {
  it(`1曲で ${MANUAL_GLOW_LIMIT} 回まで光らせ、それより多くは断る`, covers("F27"), () => {
    // Arrange: 出現の発光（2つ）は数えない
    const room = singing();
    room.ring();
    for (let i = 0; i < MANUAL_GLOW_LIMIT; i += 1) room.go({ kind: "manualGlow", wordId: "a-tears" });
    const manual = glowsOf(room.core).filter((glow) => glow.id.startsWith("m"));

    // Act
    const out = room.go({ kind: "manualGlow", wordId: "a-tears" });

    // Assert
    expect(manual).toHaveLength(MANUAL_GLOW_LIMIT);
    expect(manual[0]!.id).toBe("m0");
    expect(glowsOf(room.core)).toHaveLength(MANUAL_GLOW_LIMIT + 2);
    expect(types(out)).toEqual(["admin.rejected"]);
  });
});

describe("既定の設定（12/11 決定）", () => {
  it("既定は 3曲・相談 30秒", covers("F20"), () => {
    // Arrange
    const room = startedRoom();
    room.go({ kind: "showTitle", songId: "a1" });
    const pressedAt = room.clock.now;

    // Act
    room.go({ kind: "betStart" });

    // Assert
    expect(room.core.view().settings).toMatchObject({ songCount: 3, betSeconds: 30 });
    expect(room.core.view().deadline).toBe(pressedAt + 30_000);
  });

  it("歌唱中も、賭けは受け付けない", covers("F26"), () => {
    // Arrange
    const room = singing();

    // Act
    const out = room.core.handle(room.bob, place("op9", "a-summer", 100));

    // Assert
    expect(out).toEqual([
      { to: { memberId: room.bob }, message: { type: "bet.rejected", opId: "op9", reason: "closed" } },
    ]);
  });
});
