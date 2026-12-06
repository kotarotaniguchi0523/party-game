import { describe, expect, it } from "vite-plus/test";
import { RoomCore, type Outgoing, type RoomCoreDeps, type SavedRoom } from "../src/server/room-core";
import { songOf, withoutAnswers } from "../src/shared/dataset";
import { settleRound } from "../src/shared/payout";
import type { AdminAction, ClientMessage, RoomView } from "../src/shared/protocol";
import {
  DEFAULT_SETTINGS,
  DEMO_COINS,
  GRACE_MS,
  MAX_MEMBERS,
  NICKNAME_MAX,
  RESCUE_COINS,
  type Chip,
} from "../src/shared/rules";
import {
  admin,
  artistA,
  bettingRoom,
  datasets,
  createRoom,
  hostGo,
  joinAs,
  lobbyRoom,
  lock,
  place,
  startedRoom,
  testDeps,
  undoChip,
} from "./fixtures";

const types = (out: Outgoing[]) => out.map((o) => o.message.type);
const coinsOf = (view: RoomView) => Object.fromEntries(view.teams.map((t) => [t.id, t.coins]));
const withoutVersion = (view: RoomView) => ({ ...view, version: 0 });
const nicknameOf = (core: RoomCore, memberId: string) => core.view().members.find((m) => m.id === memberId)?.nickname;

type Playing = { core: RoomCore; clock: { now: number }; go: (action: AdminAction) => Outgoing[] };

/** 1曲を開示まで進める。待機中なら曲名表示、開示のあとなら次の曲から。`bets` は締める前に置く。 */
function playSong(room: Playing, songId: string, bets: [string, string, string, Chip][] = []) {
  room.go(room.core.view().phase === "waiting" ? { kind: "showTitle", songId } : { kind: "nextSong", songId });
  room.go({ kind: "betStart" });
  for (const [member, opId, wordId, amount] of bets) room.core.handle(member, place(opId, wordId, amount));
  lock(room);
  room.go({ kind: "reveal" });
}

describe("参加と開始", () => {
  it("ロビーで参加し、メンバーがいれば開始できる", () => {
    const { core } = createRoom();
    expect(core.view()).toMatchObject({ phase: "lobby", version: 0, members: [], played: 0 });
    expect(core.view().teams.map((t) => t.name)).toEqual(["チーム1", "チーム2", "チーム3"]);

    const noOne = core.handle("nobody", admin(core, { kind: "startGame" }));
    expect(noOne).toEqual([
      { to: { memberId: "nobody" }, message: { type: "admin.rejected", version: 0, reason: "invalid" } },
    ]);

    const joined = core.join({ nickname: "たろう", teamId: "t1" });
    if ("error" in joined) throw new Error(joined.error);
    expect(joined.pass).toEqual({ code: "1234", memberId: "id1", token: "id2" });
    expect(nicknameOf(core, "id1")).toBe("たろう");
    expect(joined.out).toEqual([{ to: "all", message: expect.objectContaining({ type: "room.snapshot" }) }]);
    expect(joined.out[0]!.message).not.toHaveProperty("you");
    expect(core.authenticate("id1", "id2")).toBe(true);
    expect(core.authenticate("id1", "id1")).toBe(false);
    expect(core.authenticate("toString", "id2")).toBe(false);
    expect(JSON.stringify(core.view())).not.toContain("id2");

    // 受け付けた操作は、全員への局面のあとに送った人へ受け付けたことを返す
    const out = core.handle("id1", admin(core, { kind: "startGame" }));
    expect(out).toEqual([
      { to: "all", message: expect.objectContaining({ type: "room.snapshot" }) },
      { to: { memberId: "id1" }, message: { type: "admin.accepted" } },
    ]);
    expect(core.view()).toMatchObject({ phase: "waiting", version: 1 });
    expect(core.view().teams.every((t) => t.coins === DEFAULT_SETTINGS.initialCoins)).toBe(true);
  });

  it("同じチームの同じ名前には番号を付け、名前やチームの変更も同じ規則で受け付ける", () => {
    const { core } = createRoom();
    joinAs(core, "たろう", "t1");
    expect(nicknameOf(core, joinAs(core, "たろう", "t1"))).toBe("たろう2");
    const id = joinAs(core, "たろう", "t2");
    expect(nicknameOf(core, id)).toBe("たろう");
    expect(core.join({ nickname: "はなこ", teamId: "t9" })).toEqual({ error: "invalid" });
    const out = core.handle(id, { type: "member.update", teamId: "t1" });
    expect(types(out)).toEqual(["room.snapshot"]);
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

  it("閉じたルーム、誰も入らないまま10分たったルーム、12時間操作のないルームは部屋番号を空ける", () => {
    const { core } = createRoom();
    expect(core.inUse(9 * 60_000)).toBe(true);
    expect(core.inUse(10 * 60_000)).toBe(false);
    const host = joinAs(core, "司会", "t1");
    expect(core.inUse(11 * 3_600_000)).toBe(true);
    expect(core.inUse(12 * 3_600_000)).toBe(false);
    const go = hostGo(core, host);
    go({ kind: "startGame" });
    go({ kind: "end" });
    go({ kind: "close" });
    expect(core.inUse(0)).toBe(false);
  });

  it("番号を付けても文字数の上限を超えない", () => {
    const { core } = createRoom();
    joinAs(core, "あいうえおかきくけこさし", "t1");
    expect(nicknameOf(core, joinAs(core, "あいうえおかきくけこさし", "t1"))).toBe("あいうえおかきくけこさ2");
  });

  it("番号を付けるために削るとき、絵文字を途中で割らない", () => {
    const { core } = createRoom();
    const name = "😀😀😀😀😀😀";
    const first = nicknameOf(core, joinAs(core, name, "t1"))!;
    const second = nicknameOf(core, joinAs(core, name, "t1"))!;
    expect(first).toBe(name);
    expect(second).toBe("😀😀😀😀😀2");
    expect(second.isWellFormed()).toBe(true);
    expect(second.length).toBeLessThanOrEqual(NICKNAME_MAX);
  });

  it("設定は変えた項目だけを受け取り、ほかの項目は残す。満員のルームには入れない", () => {
    const { core } = createRoom();
    const host = joinAs(core, "司会", "t1");
    core.handle(host, admin(core, { kind: "updateSettings", settings: { songCount: 5 } }));
    core.handle(host, admin(core, { kind: "updateSettings", settings: { betSeconds: 30 } }));
    expect(core.view().settings).toEqual({ ...DEFAULT_SETTINGS, songCount: 5, betSeconds: 30 });

    for (let n = 1; n < MAX_MEMBERS; n++) joinAs(core, `客${n}`, "t2");
    expect(core.join({ nickname: "もう1人", teamId: "t2" })).toEqual({ error: "full" });
  });

  it("ロビーでは設定を変えてチームを足せる（8チームまで）。版番号は変えない", () => {
    const { core } = createRoom();
    const host = joinAs(core, "司会", "t1");
    const settings = { initialCoins: 1500, songCount: 5, betSeconds: 15 } as const;
    core.handle(host, admin(core, { kind: "updateSettings", settings }));
    for (let i = 0; i < 6; i++) core.handle(host, admin(core, { kind: "addTeam" }));
    expect(core.view()).toMatchObject({ settings, version: 0 });
    expect(core.view().teams.map((t) => t.id)).toEqual(["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"]);
    expect(types(core.handle(host, admin(core, { kind: "startGame" })))).toEqual(["room.snapshot", "admin.accepted"]);
    expect(core.view().teams.every((t) => t.coins === 1500)).toBe(true);
  });

  it("版番号は局面か歌手が変わったときだけ上がる", () => {
    const { core, go } = startedRoom();
    const version = core.view().version;
    go({ kind: "changeArtist", artistId: "artist-a" });
    expect(core.view().version).toBe(version);
    go({ kind: "changeArtist", artistId: "artist-b" });
    expect(core.view().version).toBe(version + 1);
    go({ kind: "showTitle", songId: "b1" });
    expect(core.view().version).toBe(version + 2);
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
    expect(go({ kind: "showTitle", songId: "a1" })).toEqual([
      { to: "all", message: expect.objectContaining({ type: "room.snapshot" }) },
      { to: { memberId: alice }, message: { type: "admin.accepted" } },
    ]);
    expect(core.view()).toMatchObject({ phase: "titleShown", songId: "a1", played: 0, deadline: null });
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
    expect(types(core.deadline())).toEqual(["room.snapshot"]);
    expect(core.view()).toMatchObject({ phase: "locked", deadline: null });
    expect(core.alarmAt()).toBeNull();
    expect(core.deadline()).toEqual([]);

    go({ kind: "reveal" });
    const view = core.view();
    expect(view).toMatchObject({ phase: "revealed", played: 1, playedSongIds: ["a1"] });
    // 夏 100 × 2.2 = 220、自転車 50 × 14 = 700。涙は外れ（結果は端末が賭けと曲から出す）
    expect(settleRound(view.bets, artistA, songOf(artistA, view.songId)!)).toEqual({
      answers: ["a-summer", "a-bike"],
      payouts: { t1: 920, t2: 0 },
      deltas: { t1: 920 - 150, t2: -500 },
    });
    expect(coinsOf(view)).toEqual({ t1: 1000 - 150 + 920, t2: 500, t3: 1000 });
    expect(view.bets).toHaveLength(3);
  });

  it("正解ワードは開示の局面でだけ載せ、取り消しや次の曲では消す。端末に渡すデータセットに答えはない", () => {
    const room = bettingRoom();
    const { core, go } = room;
    expect(core.data()).toEqual({ type: "room.data", datasets: datasets.map((each) => withoutAnswers(each)) });
    expect(JSON.stringify(core.data())).not.toContain('a-summer","a-bike');
    expect(core.view().answers).toBeNull();
    lock(room);
    expect(core.view().answers).toBeNull();
    go({ kind: "reveal" });
    expect(core.view().answers).toEqual(["a-summer", "a-bike"]);
    go({ kind: "undo" });
    expect(core.view().answers).toBeNull();
    go({ kind: "reveal" });
    go({ kind: "nextSong", songId: "a2" });
    expect(core.view().answers).toBeNull();
  });

  it("締切時刻から3秒の猶予のうちは受け付け、過ぎて届いたものは締めてから却下する", () => {
    const { core, clock, alice } = bettingRoom();
    const deadline = core.view().deadline!;
    clock.now = deadline + GRACE_MS - 1;
    expect(types(core.handle(alice, place("a:1", "a-summer", 10)))).toEqual(["bet.applied"]);

    clock.now = deadline + GRACE_MS;
    const out = core.handle(alice, place("a:2", "a-summer", 10));
    expect(types(out)).toEqual(["room.snapshot", "bet.rejected"]);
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

  it("置いたチップと同じ操作番号がまた届いたら二重に置かず、同じ結果を送った端末にだけ返す", () => {
    const { core, alice, bob } = bettingRoom();
    const first = core.handle(alice, place("a:1", "a-summer", 100));
    const again = core.handle(alice, place("a:1", "a-summer", 100));
    expect(again).toEqual([{ to: { memberId: alice }, message: first[0]!.message }]);
    // ほかの端末が同じ番号を使っても、置かせない
    expect(core.handle(bob, place("a:1", "a-summer", 100)).at(-1)!.message).toMatchObject({ reason: "invalid" });
    expect(core.view().teams[0]!.coins).toBe(900);

    expect(core.view().bets).toHaveLength(1);
  });

  it("中断すると賭けを全部戻して曲名表示に戻り、ラウンドは数えない", () => {
    const room = bettingRoom();
    const { core, alice, bob, go } = room;
    const titleShown = coinsOf(core.view());
    core.handle(alice, place("a:1", "a-summer", 500));
    core.handle(bob, place("b:1", "a-bike", 100));
    go({ kind: "abort" });
    expect(core.view()).toMatchObject({ phase: "titleShown", bets: [], deadline: null, played: 0, playedSongIds: [] });
    expect(coinsOf(core.view())).toEqual(titleShown);

    go({ kind: "betStart" });
    core.handle(alice, place("a:2", "a-summer", 500));
    lock(room);
    go({ kind: "abort" });
    expect(core.view()).toMatchObject({ phase: "titleShown", bets: [], played: 0 });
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
    expect(core.view()).toMatchObject({ phase: "titleShown", playedSongIds: [], played: 0 });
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
    expect(types(core.handle(alice, message))).toEqual(["room.snapshot", "admin.accepted"]);
    expect(core.handle(bob, message)).toEqual([
      { to: { memberId: bob }, message: { type: "admin.rejected", version: core.view().version, reason: "stale" } },
    ]);
    // 答えの開示の二度押しも、点数が二重に入らない（例外19）
    core.handle(alice, admin(core, { kind: "betStart" }));
    core.handle(alice, place("a:1", "a-summer", 100));
    lock(room);
    const reveal = admin(core, { kind: "reveal" });
    core.handle(alice, reveal);
    const coins = coinsOf(core.view());
    expect(core.handle(bob, reveal)[0]!.message).toMatchObject({ type: "admin.rejected", reason: "stale" });
    expect(coinsOf(core.view())).toEqual(coins);
  });

  it("曲名を出せるのは、選んだ歌手のまだ流していない曲で、曲数が残っているときだけ", () => {
    const room = createRoom({ ...DEFAULT_SETTINGS, songCount: 5 });
    const { core } = room;
    const go = hostGo(core, joinAs(core, "司会", "t1"));
    const played = { ...room, go };
    const rejected = (out: Outgoing[]) => out[0]!.message.type === "admin.rejected";
    go({ kind: "startGame" });
    expect(rejected(go({ kind: "showTitle", songId: "a1" }))).toBe(true); // 歌手を選んでいない
    expect(rejected(go({ kind: "changeArtist", artistId: "nobody" }))).toBe(true);
    go({ kind: "changeArtist", artistId: "artist-a" });
    expect(rejected(go({ kind: "showTitle", songId: "b1" }))).toBe(true); // 別の歌手の曲

    playSong(played, "a1");
    expect(rejected(go({ kind: "nextSong", songId: "a1" }))).toBe(true); // 流した曲
    expect(rejected(go({ kind: "final" }))).toBe(true); // 曲数が残っている
    playSong(played, "a2");
    playSong(played, "a3");
    go({ kind: "changeArtist", artistId: "artist-b" });
    playSong(played, "b1");
    playSong(played, "b2");
    expect(core.view()).toMatchObject({ phase: "revealed", played: 5 });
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
    const { core, alice, bob, go } = room;
    playSong(room, "a1", [
      [alice, "a:1", "a-summer", 100], // +120
      [bob, "b:1", "a-bike", 10], // +130
    ]);
    playSong(room, "a2", [
      [alice, "a:2", "a-tears", 100], // +320
      [bob, "b:2", "a-tears", 100], // +320（同じ値は先の方）
    ]);
    go({ kind: "end" });
    expect(core.view().final).toEqual({
      bestHit: { teamId: "t2", artistId: "artist-a", wordId: "a-bike", odds: 14 },
      bestRound: { teamId: "t1", delta: 320, round: 2 },
    });
    expect(core.view()).toMatchObject({ phase: "finished", songId: null, bets: [] });
    expect(core.view().playedSongIds).toEqual(["a1", "a2"]);

    go({ kind: "playAgain" });
    expect(core.view()).toMatchObject({ phase: "lobby", final: null });
    expect(core.view().members).toHaveLength(2);
    expect(core.join({ nickname: "新入り", teamId: "t3" })).toHaveProperty("pass");
    go({ kind: "startGame" });
    expect(core.view()).toMatchObject({ phase: "waiting", playedSongIds: [], played: 0, artistId: "artist-a" });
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
      expect(core.view().demo).toEqual({ phase: "practicing", coins: { t1: 1000, t2: 1000, t3: 1000 }, bets: [] });
      expect(core.handle(alice, place("d:1", "d1", 500))).toEqual([
        { to: "all", message: expect.objectContaining({ type: "bet.applied", coins: 500, demo: true }) },
      ]);
      core.handle(bob, place("d:2", "d8", 100));
      core.handle(bob, undoChip("d:3", "d:2"));
      expect(core.handle(bob, place("d:4", "a-summer", 10)).at(-1)!.message).toMatchObject({ reason: "invalid" });
      go({ kind: "demoReveal" });
      // きみ 500 × 1.5 = 750
      expect(core.view().demo).toMatchObject({ phase: "practiceRevealed", coins: { t1: 1250, t2: 1000, t3: 1000 } });
      expect(core.handle(alice, place("d:5", "d1", 10)).at(-1)!.message).toMatchObject({ reason: "closed" });
      go({ kind: "demoRetry" });
      expect(core.view().demo).toMatchObject({ phase: "practicing", coins: { t1: 1000 }, bets: [] });
      go({ kind: "demoEnd" });
      expect(core.view().demo).toBeNull();
    });

    // デモの出入りは取り消しの1段階に数えない（例外45）
    go({ kind: "undo" });
    expect(core.view().phase).toBe("locked");
  });

  it("待機のデモ中は本番を進める操作も、チーム追加も取り消しも却下し、デモの操作は局面が合うときだけ受け付ける", () => {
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
        { kind: "addTeam" },
        { kind: "undo" },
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

  it("開示から入ったデモの中でも開示を取り消せる。デモは開いたまま、下の局面だけ受付終了に戻る（例外45）", () => {
    const room = bettingRoom();
    const { core, alice, go } = room;
    core.handle(alice, place("a:1", "a-bike", 100));
    lock(room);
    const locked = core.view();
    go({ kind: "reveal" });
    go({ kind: "demoStart" });
    go({ kind: "demoReveal" });
    const demo = core.view().demo;

    go({ kind: "undo" });
    expect(core.view()).toMatchObject({ phase: "locked", version: locked.version + 2, demo, answers: null });
    expect(coinsOf(core.view())).toEqual(coinsOf(locked));
    // 受付終了に戻ったあとは、デモの中から本番を進めない
    expect(types(go({ kind: "reveal" }))).toEqual(["admin.rejected"]);
    expect(types(go({ kind: "undo" }))).toEqual(["admin.rejected"]);
    go({ kind: "demoEnd" });
    expect(withoutVersion(core.view())).toEqual(withoutVersion(locked));
    go({ kind: "reveal" });
    expect(core.view().phase).toBe("revealed");
  });

  it("ロビーのデモ中もチームを足せ、足したチームにも練習用のコインを配る（決定18）", () => {
    const { core, alice, go } = lobbyRoom();
    go({ kind: "demoStart" });
    go({ kind: "addTeam" });
    expect(core.view().teams.map((t) => t.id)).toEqual(["t1", "t2", "t3", "t4"]);
    expect(core.view()).toMatchObject({ version: 0, demo: { phase: "practicing", coins: { t4: DEMO_COINS } } });
    core.handle(alice, { type: "member.update", teamId: "t4" });
    expect(types(core.handle(alice, place("d:1", "d1", 100)))).toEqual(["bet.applied"]);
    expect(core.view().demo?.coins.t4).toBe(DEMO_COINS - 100);
    go({ kind: "demoReveal" });
    go({ kind: "demoRetry" });
    expect(core.view().demo?.coins).toEqual({ t1: DEMO_COINS, t2: DEMO_COINS, t3: DEMO_COINS, t4: DEMO_COINS });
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
  /** JSON を通した保存を戻す。戻せることも確かめる。 */
  function restore(deps: RoomCoreDeps, saved: SavedRoom) {
    const core = RoomCore.restore(deps, saved);
    expect(core).not.toBeNull();
    return core!;
  }

  /** JSON を通して復元し、表示と、続けて同じ操作をしたときの結果が元と同じかを確かめる。 */
  function expectSameAfterRestore(room: ReturnType<typeof startedRoom>, next: ClientMessage, by = room.host) {
    const saved = JSON.parse(JSON.stringify(room.core.save()));
    const restored = restore(room.deps, saved);
    expect(restored.view()).toEqual(room.core.view());
    expect(restored.save()).toEqual(saved);
    expect(restored.alarmAt()).toBe(room.core.alarmAt());
    expect(restored.handle(by, next)).toEqual(room.core.handle(by, next));
    expect(restored.save()).toEqual(room.core.save());
    expect(restored.authenticate(room.alice, "id2")).toBe(true);
    return restored;
  }

  it("どの局面でも、保存して戻したルームは元と同じに振る舞う", () => {
    const room = lobbyRoom();
    const { core, alice, bob } = room;
    const act = (action: AdminAction) => expectSameAfterRestore(room, admin(core, action));

    act({ kind: "demoStart" });
    expectSameAfterRestore(room, place("d:1", "d1", 100));
    act({ kind: "demoEnd" });
    act({ kind: "startGame" });
    act({ kind: "changeArtist", artistId: "artist-a" });
    act({ kind: "showTitle", songId: "a1" });
    act({ kind: "betStart" });
    core.handle(alice, place("a:1", "a-summer", 100));
    // 置いたチップも戻るので、復元後の送り直しも二重にならない
    expectSameAfterRestore(room, place("a:1", "a-summer", 100), alice);
    expectSameAfterRestore(room, undoChip("b:1", "a:1"), bob);
    lock(room);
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
    expect(restore(room.deps, saved).view().phase).toBe("betting");

    room.clock.now = room.core.alarmAt()!;
    const restored = restore(room.deps, saved);
    expect(restored.view()).toMatchObject({ phase: "locked", deadline: null, bets: [expect.anything()] });
    expect(restored.alarmAt()).toBeNull();
    expect(types(restored.deadline())).toEqual(["room.snapshot"]);
    expect(restored.deadline()).toEqual([]);

    const other = restore(room.deps, saved);
    expect(types(other.handle(room.bob, place("b:1", "a-bike", 10)))).toEqual(["room.snapshot", "bet.rejected"]);

    // 司会者の操作が通れば、その結果の全員へのスナップショット1つと受け付けの知らせだけを返す。断られたら締めた分も添える
    const host = restore(room.deps, saved);
    const go = hostGo(host, room.alice);
    expect(types(go({ kind: "betStart" }))).toEqual(["room.snapshot", "admin.rejected"]);
    expect(types(go({ kind: "reveal" }))).toEqual(["room.snapshot", "admin.accepted"]);
    expect(host.phase).toBe("revealed");
  });

  it("ルームは作ったときのデータセットで戻すので、新しい版のデータが入っても続けられる（例外30）", () => {
    const room = bettingRoom();
    room.core.handle(room.alice, place("a:1", "a-bike", 100));
    // DO にはルームと一緒に、作ったときのデータセットを置いている
    const stored = JSON.parse(JSON.stringify({ saved: room.core.save(), datasets }));
    // 新しい版では曲A1 がなくなり、新しいルームはそちらを使う
    const next = [{ ...artistA, songs: [{ id: "a9", title: "新曲", answers: ["a-sky"] }] }];
    expect(createRoom(DEFAULT_SETTINGS, next).core.data()).toMatchObject({ datasets: [{ songs: [{ id: "a9" }] }] });

    const { deps, clock } = testDeps(stored.datasets);
    const restored = restore(deps, stored.saved);
    lock({ core: restored, clock });
    hostGo(restored, room.alice)({ kind: "reveal" });
    expect(restored.view()).toMatchObject({ phase: "revealed", songId: "a1", answers: ["a-summer", "a-bike"] });
    expect(restored.view().teams[0]!.coins).toBe(1000 - 100 + 1400);
  });

  it("機械の版が違う保存や、前の形の保存は戻さずに捨てる", () => {
    const room = startedRoom();
    room.go({ kind: "demoStart" });
    const saved: SavedRoom = JSON.parse(JSON.stringify(room.core.save()));
    expect(saved.room.machine).toEqual({ id: "room", version: "1" });
    expect(saved.demo?.machine).toEqual({ id: "demo", version: "1" });
    expect(
      RoomCore.restore(room.deps, { ...saved, room: { ...saved.room, machine: { id: "room", version: "0" } } }),
    ).toBeNull();
    expect(
      RoomCore.restore(room.deps, { ...saved, demo: { ...saved.demo!, machine: { id: "demo", version: "0" } } }),
    ).toBeNull();
    // 版を入れる前の形（局面と context だけ）
    const old = JSON.parse(JSON.stringify({ ...saved, room: { value: "betting", context: {} }, demo: null }));
    expect(RoomCore.restore(room.deps, old)).toBeNull();
  });
});

describe("保存するか（dirty）", () => {
  /** 保存してから操作し、返したメッセージと、書く必要があるかを返す。 */
  function afterSave(core: RoomCore, act: () => unknown) {
    core.save();
    const out = act();
    return { out, dirty: core.dirty };
  }

  it("作ったばかりのルームと、受け付けた操作は保存がいり、保存すると下りる", () => {
    const { core } = createRoom();
    expect(core.dirty).toBe(true);
    core.save();
    expect(core.dirty).toBe(false);
    const host = joinAs(core, "アリス", "t1");
    expect(core.dirty).toBe(true);
    const go = hostGo(core, host);
    expect(afterSave(core, () => go({ kind: "demoStart" })).dirty).toBe(true);
    expect(afterSave(core, () => core.handle(host, place("d:1", "d1", 100))).dirty).toBe(true);
    expect(afterSave(core, () => go({ kind: "demoEnd" })).dirty).toBe(true);
    expect(afterSave(core, () => core.handle(host, { type: "member.update", nickname: "司会" })).dirty).toBe(true);
  });

  it("却下した賭け、同じ操作番号の送り直し、古い版や今はできない司会者の操作は書かない", () => {
    const room = bettingRoom();
    const { core, alice, bob } = room;
    core.handle(alice, place("a:1", "a-summer", 100));
    expect(afterSave(core, () => core.handle(alice, place("a:1", "a-summer", 100))).dirty).toBe(false);
    expect(afterSave(core, () => core.handle(bob, place("a:1", "a-summer", 100))).dirty).toBe(false);
    expect(afterSave(core, () => core.handle(bob, place("b:1", "nope", 10))).dirty).toBe(false);
    expect(afterSave(core, () => core.handle(bob, undoChip("b:2", "a:1"))).dirty).toBe(false);
    const stale = { type: "admin", expectedVersion: core.view().version - 1, action: { kind: "abort" } } as const;
    expect(afterSave(core, () => core.handle(alice, stale)).dirty).toBe(false);
    expect(afterSave(core, () => room.go({ kind: "reveal" })).dirty).toBe(false);
    // 締め切ったあとの賭けは断るが、締めたこと自体は書く
    room.clock.now = core.alarmAt()!;
    expect(afterSave(core, () => core.handle(bob, place("b:3", "a-bike", 10))).dirty).toBe(true);
    expect(afterSave(core, () => core.handle(bob, place("b:4", "a-bike", 10))).dirty).toBe(false);
  });

  it("名前もチームも変わらない変更は、書かず、誰にも配らない", () => {
    const { core, alice, bob } = lobbyRoom();
    core.handle(bob, { type: "member.update", nickname: "アリス", teamId: "t1" });
    expect(nicknameOf(core, bob)).toBe("アリス2");
    const unchanged = { out: [], dirty: false };
    expect(afterSave(core, () => core.handle(alice, { type: "member.update", teamId: "t1" }))).toEqual(unchanged);
    // 番号付きの名前の人が元の名前を選び直しても、同じ番号になるだけ
    expect(afterSave(core, () => core.handle(bob, { type: "member.update", nickname: "アリス" }))).toEqual(unchanged);
    // 受け付けない変更（ないチーム）も書かず、送った人に今の状態を返して表示を戻させる
    const refused = afterSave(core, () => core.handle(bob, { type: "member.update", teamId: "t9" }));
    expect(refused).toEqual({ out: [{ to: { memberId: bob }, message: expect.anything() }], dirty: false });
  });

  it("保存してから締切を過ぎて戻したルームは、締めた分を書く", () => {
    const room = bettingRoom();
    const saved = JSON.parse(JSON.stringify(room.core.save()));
    expect(RoomCore.restore(room.deps, saved)!.dirty).toBe(false);
    room.clock.now = room.core.alarmAt()!;
    expect(RoomCore.restore(room.deps, saved)!.dirty).toBe(true);
  });

  it("保存できなかった操作は、送った人にだけ今ある却下の知らせで断る", () => {
    const { core, alice } = lobbyRoom();
    const to = { memberId: alice };
    expect(core.refuse(alice, place("a:1", "d1", 10))).toEqual([
      { to, message: { type: "bet.rejected", opId: "a:1", reason: "invalid" } },
    ]);
    expect(core.refuse(alice, undoChip("a:2", "a:1"))).toEqual([
      { to, message: { type: "bet.rejected", opId: "a:2", reason: "invalid" } },
    ]);
    expect(core.refuse(alice, admin(core, { kind: "startGame" }))).toEqual([
      { to, message: { type: "admin.rejected", version: 0, reason: "invalid" } },
    ]);
    expect(types(core.refuse(alice, { type: "member.update", teamId: "t2" }))).toEqual(["room.snapshot"]);
  });
});
