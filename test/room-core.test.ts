import { describe, expect, it } from "vitest";
import { RoomCore, type Outgoing } from "../src/server/room-core";
import type { ClientMessage, RoomView } from "../src/shared/protocol";
import { DEFAULT_SETTINGS, GRACE_MS, RESCUE_COINS } from "../src/shared/rules";
import { admin, createRoom, joinAs } from "./fixtures";

const place = (opId: string, wordId: string, amount: 10 | 50 | 100 | 500): ClientMessage => ({
  type: "bet.place",
  opId,
  wordId,
  amount,
});
const undoChip = (opId: string, target: string): ClientMessage => ({ type: "bet.undo", opId, target });
const types = (out: Outgoing[]) => out.map((o) => o.message.type);
const coinsOf = (view: RoomView) => Object.fromEntries(view.teams.map((t) => [t.id, t.coins]));
const withoutVersion = (view: RoomView) => ({ ...view, version: 0 });

/** 2チームに1人ずつ入れて開始し、歌手Aを選んだ待機の局面。 */
function startedRoom(settings = DEFAULT_SETTINGS) {
  const room = createRoom(settings);
  const alice = joinAs(room.core, "アリス", "t1");
  const bob = joinAs(room.core, "ボブ", "t2");
  const host = alice;
  const go = (action: Parameters<typeof admin>[1], by = host) => room.core.handle(by, admin(room.core, action));
  go({ kind: "startGame" });
  go({ kind: "changeArtist", artistId: "artist-a" });
  return { ...room, alice, bob, host, go };
}

/** 曲名を出して BETスタートまで進める。 */
function bettingRoom(settings = DEFAULT_SETTINGS) {
  const room = startedRoom(settings);
  room.go({ kind: "showTitle", songId: "a1" });
  room.go({ kind: "betStart" });
  return room;
}

function lock(room: ReturnType<typeof bettingRoom>) {
  room.clock.now = room.core.alarmAt()!;
  return room.core.deadline();
}

describe("参加と開始", () => {
  it("ロビーで参加し、メンバーがいれば開始できる", () => {
    const { core } = createRoom();
    expect(core.view()).toMatchObject({ phase: "lobby", version: 0, members: [], round: 0 });
    expect(core.view().teams.map((t) => t.name)).toEqual(["チーム1", "チーム2", "チーム3"]);

    const noOne = core.handle("nobody", admin(core, { kind: "startGame" }));
    expect(noOne).toEqual([
      { to: { memberId: "nobody" }, message: { type: "admin.rejected", version: 0, reason: "invalid" } },
    ]);

    const joined = core.join({ nickname: "  たろう ", teamId: "t1" });
    if ("error" in joined) throw new Error(joined.error);
    expect(joined.nickname).toBe("たろう");
    expect(joined.pass).toEqual({ code: "1234", memberId: "id1", token: "id2" });
    expect(joined.out).toEqual([
      {
        to: { memberId: "id1" },
        message: expect.objectContaining({ type: "room.snapshot", you: { memberId: "id1" } }),
      },
    ]);
    expect(core.authenticate("id1", "id2")).toBe(true);
    expect(core.authenticate("id1", "id1")).toBe(false);
    expect(core.authenticate("toString", "id2")).toBe(false);
    expect(JSON.stringify(core.view())).not.toContain("id2");

    const out = core.handle("id1", admin(core, { kind: "startGame" }));
    expect(types(out)).toEqual(["room.snapshot"]);
    expect(core.view()).toMatchObject({ phase: "waiting", version: 1 });
    expect(core.view().teams.every((t) => t.coins === DEFAULT_SETTINGS.initialCoins)).toBe(true);
  });

  it("同じチームの同じ名前には番号を付け、名前やチームの変更も同じ規則で受け付ける", () => {
    const { core } = createRoom();
    joinAs(core, "たろう", "t1");
    const second = core.join({ nickname: "たろう", teamId: "t1" });
    const other = core.join({ nickname: "たろう", teamId: "t2" });
    expect("nickname" in second && second.nickname).toBe("たろう2");
    expect("nickname" in other && other.nickname).toBe("たろう");
    expect(core.join({ nickname: "   ", teamId: "t1" })).toEqual({ error: "invalid" });
    expect(core.join({ nickname: "はなこ", teamId: "t9" })).toEqual({ error: "invalid" });

    const id = "nickname" in other ? other.pass.memberId : "";
    const out = core.handle(id, { type: "member.update", teamId: "t1" });
    expect(out).toHaveLength(3);
    expect(core.view().members.find((m) => m.id === id)).toEqual({ id, nickname: "たろう3", teamId: "t1" });
    expect(core.peek()).toEqual({
      phase: "lobby",
      teams: [
        { id: "t1", name: "チーム1", memberCount: 3 },
        { id: "t2", name: "チーム2", memberCount: 0 },
        { id: "t3", name: "チーム3", memberCount: 0 },
      ],
    });
  });

  it("ロビーでは設定を変えてチームを足せる（8チームまで）。版番号は変えない", () => {
    const { core } = createRoom();
    const host = joinAs(core, "司会", "t1");
    const settings = { initialCoins: 1500, songCount: 5, betSeconds: 15 } as const;
    core.handle(host, admin(core, { kind: "updateSettings", settings }));
    for (let i = 0; i < 6; i++) core.handle(host, admin(core, { kind: "addTeam" }));
    expect(core.view()).toMatchObject({ settings, version: 0 });
    expect(core.view().teams.map((t) => t.id)).toEqual(["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"]);
    expect(core.handle(host, admin(core, { kind: "startGame" }))).toHaveLength(1);
    expect(core.view().teams.every((t) => t.coins === 1500)).toBe(true);
  });

  it("開始後は参加もチームや名前の変更も断り、ロビーの操作も受け付けない", () => {
    const { core, alice } = startedRoom();
    expect(core.join({ nickname: "あとから", teamId: "t1" })).toEqual({ error: "started" });
    const before = JSON.stringify(core.view());
    const out = core.handle(alice, { type: "member.update", nickname: "改名" });
    expect(out).toEqual([{ to: { memberId: alice }, message: expect.objectContaining({ type: "room.snapshot" }) }]);
    expect(types(core.handle(alice, admin(core, { kind: "addTeam" })))).toEqual(["admin.rejected"]);
    expect(JSON.stringify(core.view())).toBe(before);
    expect(core.authenticate(alice, "id2")).toBe(true);
  });
});

describe("1曲の流れ", () => {
  it("曲名表示、BETスタート、締め切り、開示", () => {
    const { core, clock, alice, bob, go } = startedRoom();
    expect(types(go({ kind: "showTitle", songId: "a1" }))).toEqual(["room.snapshot", "room.snapshot"]);
    expect(core.view()).toMatchObject({ phase: "titleShown", songId: "a1", round: 1, deadline: null });
    expect(types(core.handle(alice, place("x:1", "a-summer", 100)))).toEqual(["bet.rejected"]);

    const startedAt = clock.now;
    go({ kind: "betStart" });
    expect(core.view()).toMatchObject({ phase: "betting", deadline: startedAt + 20_000 });
    expect(core.alarmAt()).toBe(startedAt + 20_000 + GRACE_MS);

    const applied = core.handle(alice, place(`${alice}:1`, "a-summer", 100));
    expect(applied).toEqual([
      {
        to: "all",
        message: {
          type: "bet.applied",
          op: {
            kind: "place",
            bet: { opId: `${alice}:1`, memberId: alice, teamId: "t1", wordId: "a-summer", amount: 100 },
          },
          teamId: "t1",
          coins: 900,
          demo: false,
        },
      },
    ]);
    core.handle(alice, place(`${alice}:2`, "a-bike", 50));
    core.handle(bob, place(`${bob}:1`, "a-tears", 500));
    expect(core.handle(bob, place(`${bob}:2`, "a-sky", 10))).toEqual([
      { to: { memberId: bob }, message: { type: "bet.rejected", opId: `${bob}:2`, reason: "invalid" } },
    ]);

    clock.now = core.alarmAt()! - 1;
    expect(core.deadline()).toEqual([]);
    clock.now += 1;
    expect(types(core.deadline())).toEqual(["room.snapshot", "room.snapshot"]);
    expect(core.view()).toMatchObject({ phase: "locked", deadline: null });
    expect(core.alarmAt()).toBeNull();
    expect(core.deadline()).toEqual([]);

    go({ kind: "reveal" });
    const view = core.view();
    expect(view).toMatchObject({ phase: "revealed", round: 1, playedSongIds: ["a1"] });
    // 夏 100 × 2.2 = 220、自転車 50 × 14 = 700。涙は外れ
    expect(view.result).toEqual({ answers: ["a-summer", "a-bike"], deltas: { t1: 920 - 150, t2: -500 } });
    expect(coinsOf(view)).toEqual({ t1: 1000 - 150 + 920, t2: 500, t3: 1000 });
    expect(view.bets).toHaveLength(3);
  });

  it("締切時刻から3秒の猶予のうちは受け付け、過ぎて届いたものは締めてから却下する", () => {
    const { core, clock, alice } = bettingRoom();
    const deadline = core.view().deadline!;
    clock.now = deadline + GRACE_MS - 1;
    expect(types(core.handle(alice, place("a:1", "a-summer", 10)))).toEqual(["bet.applied"]);

    clock.now = deadline + GRACE_MS;
    const out = core.handle(alice, place("a:2", "a-summer", 10));
    expect(types(out)).toEqual(["room.snapshot", "room.snapshot", "bet.rejected"]);
    expect(out.at(-1)).toEqual({
      to: { memberId: alice },
      message: { type: "bet.rejected", opId: "a:2", reason: "closed" },
    });
    expect(core.view()).toMatchObject({ phase: "locked", bets: [expect.objectContaining({ opId: "a:1" })] });
    // アラームが後から来ても二度は締めない
    expect(core.deadline()).toEqual([]);
  });

  it("同じチームの2人が同時に置いて残高を超えたら、後から届いた方を却下する", () => {
    const room = createRoom({ ...DEFAULT_SETTINGS, initialCoins: 500 });
    const { core } = room;
    const a = joinAs(core, "A", "t1");
    const b = joinAs(core, "B", "t1");
    core.handle(a, admin(core, { kind: "startGame" }));
    core.handle(a, admin(core, { kind: "changeArtist", artistId: "artist-b" }));
    core.handle(a, admin(core, { kind: "showTitle", songId: "b1" }));
    core.handle(a, admin(core, { kind: "betStart" }));

    expect(types(core.handle(a, place("a:1", "b-love", 500)))).toEqual(["bet.applied"]);
    expect(core.handle(b, place("b:1", "b-star", 10))).toEqual([
      { to: { memberId: b }, message: { type: "bet.rejected", opId: "b:1", reason: "insufficient" } },
    ]);
    expect(core.view().teams[0]!.coins).toBe(0);
    expect(core.view().bets).toHaveLength(1);
  });

  it("自分の端末のチップだけを外せる。ほかの人の分は notYours、締め切り後は closed", () => {
    const room = bettingRoom();
    const { core, alice, bob } = room;
    core.handle(alice, place("a:1", "a-summer", 100));
    core.handle(alice, place("a:2", "a-tears", 50));

    expect(core.handle(bob, undoChip("b:1", "a:2"))).toEqual([
      { to: { memberId: bob }, message: { type: "bet.rejected", opId: "b:1", reason: "notYours" } },
    ]);
    expect(core.handle(alice, undoChip("a:3", "a:2"))).toEqual([
      {
        to: "all",
        message: {
          type: "bet.applied",
          op: { kind: "undo", opId: "a:3", target: "a:2" },
          teamId: "t1",
          coins: 900,
          demo: false,
        },
      },
    ]);
    expect(core.view().bets.map((b) => b.opId)).toEqual(["a:1"]);
    expect(core.handle(alice, undoChip("a:4", "a:2")).at(-1)!.message).toMatchObject({ reason: "invalid" });

    lock(room);
    expect(core.handle(alice, undoChip("a:5", "a:1")).at(-1)!.message).toMatchObject({ reason: "closed" });
    expect(core.view().bets.map((b) => b.opId)).toEqual(["a:1"]);
  });

  it("同じ操作番号が2回届いたら二重に適用せず、前の結果を送った端末にだけ返す", () => {
    const { core, alice } = bettingRoom();
    const first = core.handle(alice, place("a:1", "a-summer", 100));
    const again = core.handle(alice, place("a:1", "a-summer", 100));
    expect(again).toEqual([{ to: { memberId: alice }, message: first[0]!.message }]);
    expect(core.view().teams[0]!.coins).toBe(900);

    const rejected = core.handle(alice, place("a:2", "a-sky", 100));
    expect(core.handle(alice, place("a:2", "a-summer", 100))).toEqual(rejected);
    expect(core.view().bets).toHaveLength(1);
  });

  it("中断すると賭けを全部戻して曲名表示に戻り、ラウンドは数えない", () => {
    const room = bettingRoom();
    const { core, alice, bob, go } = room;
    const titleShown = coinsOf(core.view());
    core.handle(alice, place("a:1", "a-summer", 500));
    core.handle(bob, place("b:1", "a-bike", 100));
    go({ kind: "abort" });
    expect(core.view()).toMatchObject({ phase: "titleShown", bets: [], deadline: null, round: 1, playedSongIds: [] });
    expect(coinsOf(core.view())).toEqual(titleShown);

    go({ kind: "betStart" });
    core.handle(alice, place("a:2", "a-summer", 500));
    lock(room);
    go({ kind: "abort" });
    expect(core.view()).toMatchObject({ phase: "titleShown", bets: [], round: 1 });
    expect(coinsOf(core.view())).toEqual(titleShown);
  });

  it("開示の取り消しで、払い戻しと流した曲の印を開示の前のとおりに戻す", () => {
    const room = bettingRoom();
    const { core, alice, bob, go } = room;
    core.handle(alice, place("a:1", "a-bike", 500));
    core.handle(bob, place("b:1", "a-tears", 100));
    lock(room);
    const locked = core.view();

    go({ kind: "reveal" });
    expect(core.view().teams[0]!.coins).toBe(500 + 7000);
    go({ kind: "undo" });
    expect(withoutVersion(core.view())).toEqual(withoutVersion(locked));
    expect(core.view().version).toBe(locked.version + 2);

    // 取り消してから中断すれば、その曲はなかったことになる（例外22）
    go({ kind: "abort" });
    expect(core.view()).toMatchObject({ phase: "titleShown", playedSongIds: [], round: 1 });
    expect(coinsOf(core.view())).toEqual({ t1: 1000, t2: 1000, t3: 1000 });
  });

  it("取り消しは直前の1段階だけ", () => {
    const room = bettingRoom();
    const { core, go } = room;
    lock(room);
    go({ kind: "reveal" });
    go({ kind: "undo" });
    expect(core.view().phase).toBe("locked");
    expect(go({ kind: "undo" })[0]!.message).toMatchObject({ type: "admin.rejected", reason: "invalid" });

    go({ kind: "abort" });
    go({ kind: "undo" });
    expect(core.view()).toMatchObject({ phase: "waiting", songId: null });
    expect(go({ kind: "undo" })[0]!.message).toMatchObject({ reason: "invalid" });

    go({ kind: "end" });
    go({ kind: "undo" });
    expect(core.view().phase).toBe("waiting");
    expect(go({ kind: "undo" })[0]!.message).toMatchObject({ reason: "invalid" });
  });

  it("残高が0のチームには、次の曲名を出すときに100枚を配る。曲名表示の取り消しで戻す", () => {
    const room = bettingRoom({ ...DEFAULT_SETTINGS, initialCoins: 500 });
    const { core, alice, go } = room;
    core.handle(alice, place("a:1", "a-sky", 500)); // 曲A1 の盤面にない
    core.handle(alice, place("a:2", "a-tears", 500)); // 外れ
    lock(room);
    go({ kind: "reveal" });
    expect(core.view().teams[0]!.coins).toBe(0);

    go({ kind: "nextSong", songId: "a2" });
    expect(coinsOf(core.view())).toEqual({ t1: RESCUE_COINS, t2: 500, t3: 500 });
    go({ kind: "undo" });
    expect(core.view()).toMatchObject({ phase: "waiting", songId: null });
    expect(coinsOf(core.view())).toEqual({ t1: 0, t2: 500, t3: 500 });
    go({ kind: "showTitle", songId: "a2" });
    expect(core.view().teams[0]!.coins).toBe(RESCUE_COINS);
  });

  it("司会者2人が同じ操作を同時に押したら、後の1回は stale で却下する", () => {
    const room = startedRoom();
    const { core, alice, bob } = room;
    const message = admin(core, { kind: "showTitle", songId: "a1" });
    expect(types(core.handle(alice, message))).toEqual(["room.snapshot", "room.snapshot"]);
    expect(core.handle(bob, message)).toEqual([
      { to: { memberId: bob }, message: { type: "admin.rejected", version: core.view().version, reason: "stale" } },
    ]);
    // 答えの開示の二度押しも、点数が二重に入らない（例外19）
    core.handle(alice, admin(core, { kind: "betStart" }));
    core.handle(alice, place("a:1", "a-summer", 100));
    room.clock.now = core.alarmAt()!;
    core.deadline();
    const reveal = admin(core, { kind: "reveal" });
    core.handle(alice, reveal);
    const coins = coinsOf(core.view());
    expect(core.handle(bob, reveal)[0]!.message).toMatchObject({ type: "admin.rejected", reason: "stale" });
    expect(coinsOf(core.view())).toEqual(coins);
  });

  it("曲名を出せるのは、選んだ歌手のまだ流していない曲で、曲数が残っているときだけ", () => {
    const room = createRoom({ ...DEFAULT_SETTINGS, songCount: 5 });
    const { core, clock } = room;
    const host = joinAs(core, "司会", "t1");
    const go = (action: Parameters<typeof admin>[1]) => core.handle(host, admin(core, action));
    const rejected = (out: Outgoing[]) => out[0]!.message.type === "admin.rejected";
    go({ kind: "startGame" });
    expect(rejected(go({ kind: "showTitle", songId: "a1" }))).toBe(true); // 歌手を選んでいない
    expect(rejected(go({ kind: "changeArtist", artistId: "nobody" }))).toBe(true);
    go({ kind: "changeArtist", artistId: "artist-a" });
    expect(rejected(go({ kind: "showTitle", songId: "b1" }))).toBe(true); // 別の歌手の曲

    const play = (songId: string, first: boolean) => {
      go(first ? { kind: "showTitle", songId } : { kind: "nextSong", songId });
      go({ kind: "betStart" });
      clock.now = core.alarmAt()!;
      core.deadline();
      go({ kind: "reveal" });
    };
    play("a1", true);
    expect(rejected(go({ kind: "nextSong", songId: "a1" }))).toBe(true); // 流した曲
    expect(rejected(go({ kind: "final" }))).toBe(true); // 曲数が残っている
    play("a2", false);
    play("a3", false);
    go({ kind: "changeArtist", artistId: "artist-b" });
    play("b1", true);
    play("b2", false);
    expect(core.view()).toMatchObject({ phase: "revealed", round: 5 });
    expect(rejected(go({ kind: "nextSong", songId: "a1" }))).toBe(true);
    go({ kind: "final" });
    expect(core.view().phase).toBe("finished");
    go({ kind: "undo" });
    expect(rejected(go({ kind: "showTitle", songId: "a1" }))).toBe(true);
  });
});

describe("最終結果ともう一度", () => {
  it("最高配当ワードと1曲でいちばん増えたチームを出し、もう一度遊べる", () => {
    const room = startedRoom({ ...DEFAULT_SETTINGS, songCount: 5 });
    const { core, clock, alice, bob, go } = room;
    const round = (songId: string, bets: [string, string, string, 10 | 50 | 100 | 500][]) => {
      go(core.view().phase === "waiting" ? { kind: "showTitle", songId } : { kind: "nextSong", songId });
      go({ kind: "betStart" });
      for (const [member, opId, wordId, amount] of bets) core.handle(member, place(opId, wordId, amount));
      clock.now = core.alarmAt()!;
      core.deadline();
      go({ kind: "reveal" });
    };
    round("a1", [
      [alice, "a:1", "a-summer", 100], // +120
      [bob, "b:1", "a-bike", 10], // +130
    ]);
    round("a2", [
      [alice, "a:2", "a-tears", 100], // +320
      [bob, "b:2", "a-tears", 100], // +320（同じ値は先の方）
    ]);
    go({ kind: "end" });
    expect(core.view().final).toEqual({
      bestHit: { teamId: "t2", artistId: "artist-a", wordId: "a-bike", odds: 14 },
      bestRound: { teamId: "t1", delta: 320, round: 2 },
    });
    expect(core.view()).toMatchObject({ phase: "finished", songId: null, bets: [], result: null });

    go({ kind: "playAgain" });
    expect(core.view()).toMatchObject({ phase: "lobby", final: null });
    expect(core.view().members).toHaveLength(2);
    expect(core.join({ nickname: "新入り", teamId: "t3" })).toHaveProperty("pass");
    go({ kind: "startGame" });
    expect(core.view()).toMatchObject({ phase: "waiting", playedSongIds: [], round: 0, artistId: "artist-a" });
    expect(coinsOf(core.view())).toEqual({ t1: 1000, t2: 1000, t3: 1000 });
  });

  it("何も当たらずに終えると最終結果の記録は空、閉じたら何も受け付けない", () => {
    const { core, alice, go } = startedRoom();
    go({ kind: "end" });
    expect(core.view().final).toEqual({ bestHit: null, bestRound: null });
    go({ kind: "close" });
    expect(core.view()).toMatchObject({ phase: "closed", final: { bestHit: null, bestRound: null } });
    for (const kind of ["undo", "playAgain", "demoStart"] as const) {
      expect(types(go({ kind }))).toEqual(["admin.rejected"]);
    }
    expect(types(core.handle(alice, place("a:1", "a-summer", 10)))).toEqual(["bet.rejected"]);
  });
});

describe("デモ", () => {
  /** デモに出入りしても、本番の表示（デモを除く）は1バイトも変わらない。 */
  function expectUntouched(core: RoomCore, run: () => void) {
    const before = JSON.stringify({ ...core.view(), demo: null });
    run();
    expect(JSON.stringify({ ...core.view(), demo: null })).toBe(before);
  }

  it("ロビー、待機、開示から入って出ても本番は変わらず、版番号も上がらない", () => {
    const room = bettingRoom();
    const { core, alice, bob, go } = room;
    core.handle(alice, place("a:1", "a-summer", 100));
    lock(room);
    go({ kind: "reveal" });

    expectUntouched(core, () => {
      go({ kind: "demoStart" });
      expect(core.view().demo).toEqual({
        phase: "practicing",
        coins: { t1: 1000, t2: 1000, t3: 1000 },
        bets: [],
        result: null,
      });
      expect(core.handle(alice, place("d:1", "d1", 500))).toEqual([
        { to: "all", message: expect.objectContaining({ type: "bet.applied", coins: 500, demo: true }) },
      ]);
      core.handle(bob, place("d:2", "d8", 100));
      core.handle(bob, undoChip("d:3", "d:2"));
      expect(core.handle(bob, place("d:4", "a-summer", 10)).at(-1)!.message).toMatchObject({ reason: "invalid" });
      go({ kind: "demoReveal" });
      expect(core.view().demo).toMatchObject({
        phase: "practiceRevealed",
        coins: { t1: 1250, t2: 1000, t3: 1000 },
        result: { answers: ["d1", "d3", "d6"], deltas: { t1: 250 } },
      });
      expect(core.handle(alice, place("d:5", "d1", 10)).at(-1)!.message).toMatchObject({ reason: "closed" });
      go({ kind: "demoRetry" });
      expect(core.view().demo).toMatchObject({ phase: "practicing", coins: { t1: 1000 }, bets: [], result: null });
      go({ kind: "demoEnd" });
      expect(core.view().demo).toBeNull();
    });

    // デモの出入りは取り消しの1段階に数えない（例外45）
    go({ kind: "undo" });
    expect(core.view().phase).toBe("locked");
  });

  it("デモ中は本番を進める操作とチーム追加を却下し、デモの操作は局面が合うときだけ受け付ける", () => {
    const { core, alice, go } = startedRoom();
    expect(types(go({ kind: "demoReveal" }))).toEqual(["admin.rejected"]);
    expect(types(go({ kind: "demoEnd" }))).toEqual(["admin.rejected"]);
    go({ kind: "demoStart" });
    expectUntouched(core, () => {
      for (const action of [
        { kind: "showTitle", songId: "a1" },
        { kind: "end" },
        { kind: "changeArtist", artistId: "artist-b" },
        { kind: "startGame" },
        { kind: "demoStart" },
        { kind: "demoRetry" },
      ] as const) {
        expect(types(go(action))).toEqual(["admin.rejected"]);
      }
      expect(core.join({ nickname: "途中", teamId: "t1" })).toEqual({ error: "started" });
      go({ kind: "demoReveal" });
      expect(types(go({ kind: "demoReveal" }))).toEqual(["admin.rejected"]);
    });
    expect(core.view().demo?.phase).toBe("practiceRevealed");
    core.handle(alice, { type: "member.update", nickname: "改名" });
    expect(core.view().members[0]!.nickname).toBe("アリス");
  });

  it("曲名表示から締切まではデモを開けない", () => {
    const room = bettingRoom();
    expect(types(room.go({ kind: "demoStart" }))).toEqual(["admin.rejected"]);
    lock(room);
    expect(types(room.go({ kind: "demoStart" }))).toEqual(["admin.rejected"]);
  });

  it("ロビーのデモ中も参加でき、デモを終了して開始すると練習のコインと賭けは残らない", () => {
    const { core } = createRoom();
    const host = joinAs(core, "司会", "t1");
    core.handle(host, admin(core, { kind: "demoStart" }));
    const late = joinAs(core, "遅刻", "t2");
    core.handle(late, place("l:1", "d5", 100));
    expect(core.view().demo?.coins.t2).toBe(900);
    core.handle(late, { type: "member.update", teamId: "t3" });
    expect(core.view().members.find((m) => m.id === late)?.teamId).toBe("t3");

    core.handle(host, admin(core, { kind: "startGame" }));
    expect(core.view()).toMatchObject({ phase: "waiting", demo: null, bets: [] });
    expect(coinsOf(core.view())).toEqual({ t1: 1000, t2: 1000, t3: 1000 });
  });
});

describe("保存と復元", () => {
  /** JSON を通して復元し、表示と、続けて同じ操作をしたときの結果が元と同じかを確かめる。 */
  function expectSameAfterRestore(room: ReturnType<typeof startedRoom>, next: ClientMessage, by = room.host) {
    const saved = JSON.parse(JSON.stringify(room.core.save()));
    const restored = RoomCore.restore(room.deps, saved);
    expect(restored.view()).toEqual(room.core.view());
    expect(restored.save()).toEqual(saved);
    expect(restored.alarmAt()).toBe(room.core.alarmAt());
    expect(restored.handle(by, next)).toEqual(room.core.handle(by, next));
    expect(restored.save()).toEqual(room.core.save());
    expect(restored.authenticate(room.alice, "id2")).toBe(true);
    return restored;
  }

  it("どの局面でも、保存して戻したルームは元と同じに振る舞う", () => {
    const room = createRoom();
    const alice = joinAs(room.core, "アリス", "t1");
    const bob = joinAs(room.core, "ボブ", "t2");
    const r = { ...room, alice, bob, host: alice, go: () => [] };
    const act = (action: Parameters<typeof admin>[1]) => expectSameAfterRestore(r, admin(room.core, action));
    const { core, clock } = room;

    act({ kind: "demoStart" });
    expectSameAfterRestore(r, place("d:1", "d1", 100));
    act({ kind: "demoEnd" });
    act({ kind: "startGame" });
    act({ kind: "changeArtist", artistId: "artist-a" });
    act({ kind: "showTitle", songId: "a1" });
    act({ kind: "betStart" });
    core.handle(alice, place("a:1", "a-summer", 100));
    // 処理済みの操作番号も戻るので、復元後の送り直しも二重にならない
    expectSameAfterRestore(r, place("a:1", "a-summer", 100), alice);
    expectSameAfterRestore(r, undoChip("b:1", "a:1"), bob);
    clock.now = core.alarmAt()!;
    core.deadline();
    act({ kind: "reveal" });
    act({ kind: "demoStart" });
    act({ kind: "demoReveal" });
    act({ kind: "demoEnd" });
    act({ kind: "undo" });
    act({ kind: "reveal" });
    act({ kind: "end" });
    act({ kind: "undo" });
    act({ kind: "end" });
    act({ kind: "playAgain" });
    expect(core.view().phase).toBe("lobby");
    act({ kind: "startGame" });
    act({ kind: "end" });
    act({ kind: "close" });
    expect(core.view().phase).toBe("closed");
  });

  it("締切時刻 + 猶予を過ぎてから戻すと締め、次に返すメッセージで全員に知らせる", () => {
    const room = bettingRoom();
    room.core.handle(room.alice, place("a:1", "a-summer", 100));
    const saved = JSON.parse(JSON.stringify(room.core.save()));

    room.clock.now = room.core.alarmAt()! - 1;
    expect(RoomCore.restore(room.deps, saved).view().phase).toBe("betting");

    room.clock.now = room.core.alarmAt()!;
    const restored = RoomCore.restore(room.deps, saved);
    expect(restored.view()).toMatchObject({ phase: "locked", deadline: null, bets: [expect.anything()] });
    expect(restored.alarmAt()).toBeNull();
    expect(types(restored.deadline())).toEqual(["room.snapshot", "room.snapshot"]);
    expect(restored.deadline()).toEqual([]);

    const other = RoomCore.restore(room.deps, saved);
    expect(types(other.handle(room.bob, place("b:1", "a-bike", 10)))).toEqual([
      "room.snapshot",
      "room.snapshot",
      "bet.rejected",
    ]);
  });
});
