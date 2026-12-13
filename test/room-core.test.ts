/**
 * ルームの規則（RoomCore）。公開の操作（join、handle、deadline、refuse、save、restore）に入力を渡し、
 * 返したメッセージ、表示（view、peek、data）、アラームの時刻、保存がいるか（dirty）だけを確かめる。
 */
import { describe, expect, it } from "vite-plus/test";
import { restoreRoomCore } from "../src/server/room/service/room-core";
import type { RoomCore } from "../src/server/room/service/room-core";
import type { SavedRoom } from "../src/server/room/usecase/saved";
import { withoutAnswers } from "../src/shared/dataset";
import type { AdminAction, ClientMessage, RoomView } from "../src/shared/protocol";
import { DEFAULT_SETTINGS, DEMO_COINS, GRACE_MS, MAX_MEMBERS, NICKNAME_MAX, RESCUE_COINS } from "../src/shared/rules";
import { artistSix, artistTwin } from "./datasets";
import { roomDeps } from "./fakes";
import {
  admin,
  artistA,
  artistTie,
  asIs,
  bettingRoom,
  createRoom,
  datasets,
  hostGo,
  joinAs,
  joinAsHost,
  lobbyRoom,
  lock,
  lockedRoom,
  place,
  playSong,
  restoreFrom,
  revealedRoom,
  startedRoom,
  stored,
  types,
  undoChip,
} from "./fixtures";

const coinsOf = (view: RoomView) => Object.fromEntries(view.teams.map((t) => [t.id, t.coins]));
const withoutVersion = (view: RoomView) => ({ ...view, version: 0 });
const nicknameOf = (core: RoomCore, memberId: string) =>
  core.view().members.find((member) => member.id === memberId)?.nickname;
/** 本番の表示（デモを除く）。デモに出入りしても1バイトも変わらないことを見る。 */
const mainOf = (core: RoomCore) => JSON.stringify({ ...core.view(), demo: null });

describe("参加と開始", () => {
  it("作ったばかりのルームはロビーで、メンバーはおらず、3チームある", () => {
    // Act
    const { core } = createRoom();

    // Assert
    expect(core.view()).toMatchObject({ phase: "lobby", version: 0, members: [], played: 0 });
    expect(core.view().teams.map((t) => t.name)).toEqual(["チーム1", "チーム2", "チーム3"]);
  });

  it("メンバーでない人の司会者の操作は、司会者でないので断る", () => {
    // Arrange
    const { core } = createRoom();

    // Act
    const out = core.handle("nobody", admin(core, { kind: "startGame" }));

    // Assert
    expect(out).toEqual([
      { to: { memberId: "nobody" }, message: { type: "admin.rejected", version: 0, reason: "notHost" } },
    ]);
  });

  it("参加すると参加証を返し、全員に局面を配る。参加証の札は局面に載せない", () => {
    // Arrange
    const { core } = createRoom();

    // Act
    const joined = core.join({ nickname: "たろう", teamId: "t1" });

    // Assert
    expect(joined).toEqual({
      pass: { code: "1234", memberId: "id1", token: "id2" },
      out: [{ to: "all", message: expect.objectContaining({ type: "room.snapshot" }) }],
    });
    expect(nicknameOf(core, "id1")).toBe("たろう");
    // 全員に配る局面には、だれあてかの印（you）を付けない
    expect("error" in joined ? undefined : joined.out[0]!.message).not.toHaveProperty("you");
    expect(JSON.stringify(core.view())).not.toContain("id2");
  });

  it.for([
    { name: "参加証の札が合う", memberId: "id1", token: "id2", ok: true },
    { name: "札が違う", memberId: "id1", token: "id1", ok: false },
    { name: "メンバーでない名前（Object の持ち物の名前）", memberId: "toString", token: "id2", ok: false },
  ])("参加証で本人と認めるか: $name", ({ memberId, token, ok }) => {
    // Arrange
    const { core } = createRoom();
    joinAs(core, "たろう", "t1");

    // Act
    const authenticated = core.authenticate(memberId, token);

    // Assert
    expect(authenticated).toBe(ok);
  });

  it("受け付けた操作は、全員への局面のあとに送った人へ受け付けたことを返す。開始で初めのコインを配る", () => {
    // Arrange
    const { core } = createRoom();
    const host = joinAsHost(core, "たろう", "t1");

    // Act
    const out = core.handle(host, admin(core, { kind: "startGame" }));

    // Assert
    expect(out).toEqual([
      { to: "all", message: expect.objectContaining({ type: "room.snapshot" }) },
      { to: { memberId: host }, message: { type: "admin.accepted" } },
    ]);
    expect(core.view()).toMatchObject({ phase: "waiting", version: 1 });
    expect(core.view().teams.every((t) => t.coins === DEFAULT_SETTINGS.initialCoins)).toBe(true);
  });

  it.for([
    { name: "同じチームの同じ名前には番号を付ける", teamId: "t1", nickname: "たろう2" },
    { name: "ほかのチームなら同じ名前のまま", teamId: "t2", nickname: "たろう" },
  ])("$name", ({ teamId, nickname }) => {
    // Arrange
    const { core } = createRoom();
    joinAs(core, "たろう", "t1");

    // Act
    const id = joinAs(core, "たろう", teamId);

    // Assert
    expect(nicknameOf(core, id)).toBe(nickname);
  });

  it("ないチームには入れない", () => {
    // Arrange
    const { core } = createRoom();

    // Act
    const joined = core.join({ nickname: "はなこ", teamId: "t9" });

    // Assert
    expect(joined).toEqual({ error: "invalid" });
  });

  it("チームの変更も同じ規則で番号を付けて全員に配り、のぞき見の人数も変わる", () => {
    // Arrange
    const { core } = createRoom();
    joinAs(core, "たろう", "t1");
    joinAs(core, "たろう", "t1");
    const id = joinAs(core, "たろう", "t2");

    // Act
    const out = core.handle(id, { type: "member.update", teamId: "t1" });

    // Assert
    expect(types(out)).toEqual(["room.snapshot"]);
    expect(core.view().members.find((member) => member.id === id)).toEqual({
      id,
      nickname: "たろう3",
      teamId: "t1",
    });
    expect(core.peek()).toEqual({
      phase: "lobby",
      teams: [
        { id: "t1", name: "チーム1", memberCount: 3 },
        { id: "t2", name: "チーム2", memberCount: 0 },
        { id: "t3", name: "チーム3", memberCount: 0 },
      ],
    });
  });

  it.for([
    { name: "誰も入らないまま 9 分", members: 0, idleMs: 9 * 60_000, inUse: true },
    { name: "誰も入らないまま 10 分", members: 0, idleMs: 10 * 60_000, inUse: false },
    { name: "メンバーがいて 11 時間操作がない", members: 1, idleMs: 11 * 3_600_000, inUse: true },
    { name: "メンバーがいて 12 時間操作がない", members: 1, idleMs: 12 * 3_600_000, inUse: false },
  ])("部屋番号を使っているか: $name", ({ members, idleMs, inUse }) => {
    // Arrange
    const { core } = createRoom();
    if (members > 0) joinAs(core, "司会", "t1");

    // Act
    const used = core.inUse(idleMs);

    // Assert
    expect(used).toBe(inUse);
  });

  it("閉じたルームは、すぐに部屋番号を空ける", () => {
    // Arrange
    const { core, go } = startedRoom();
    go({ kind: "end" });
    go({ kind: "close" });

    // Act
    const used = core.inUse(0);

    // Assert
    expect(used).toBe(false);
  });

  it("番号を付けても文字数の上限を超えない", () => {
    // Arrange
    const { core } = createRoom();
    joinAs(core, "あいうえおかきくけこさし", "t1");

    // Act
    const id = joinAs(core, "あいうえおかきくけこさし", "t1");

    // Assert
    expect(nicknameOf(core, id)).toBe("あいうえおかきくけこさ2");
  });

  it("番号を付けるために削るとき、絵文字を途中で割らない", () => {
    // Arrange
    const { core } = createRoom();
    const name = "😀😀😀😀😀😀";
    joinAs(core, name, "t1");

    // Act
    const second = nicknameOf(core, joinAs(core, name, "t1"))!;

    // Assert
    expect(second).toBe("😀😀😀😀😀2");
    expect(second.isWellFormed()).toBe(true);
    expect(second.length).toBeLessThanOrEqual(NICKNAME_MAX);
  });

  it("設定は変えた項目だけを受け取り、ほかの項目は残す", () => {
    // Arrange
    const { core } = createRoom();
    const host = joinAsHost(core, "司会", "t1");
    core.handle(host, admin(core, { kind: "updateSettings", settings: { songCount: 5 } }));

    // Act
    core.handle(host, admin(core, { kind: "updateSettings", settings: { betSeconds: 30 } }));

    // Assert
    expect(core.view().settings).toEqual({ ...DEFAULT_SETTINGS, songCount: 5, betSeconds: 30 });
  });

  it("満員のルームには入れない", () => {
    // Arrange
    const { core } = createRoom();
    for (let n = 0; n < MAX_MEMBERS; n++) joinAs(core, `客${n}`, "t2");

    // Act
    const joined = core.join({ nickname: "もう1人", teamId: "t2" });

    // Assert
    expect(joined).toEqual({ error: "full" });
  });

  it("ロビーで設定を変えても、版番号は変えない", () => {
    // Arrange
    const { core } = createRoom();
    const host = joinAsHost(core, "司会", "t1");
    const settings = { initialCoins: 1500, songCount: 5, betSeconds: 15 } as const;

    // Act
    core.handle(host, admin(core, { kind: "updateSettings", settings }));

    // Assert
    expect(core.view()).toMatchObject({ settings, version: 0 });
  });

  it("ロビーでチームを足せるのは5チームまでで、足しても版番号は変えない", () => {
    // Arrange
    const { core } = createRoom();
    const go = hostGo(core, joinAsHost(core, "司会", "t1"));
    for (let n = 0; n < 2; n++) go({ kind: "addTeam" });

    // Act
    const out = go({ kind: "addTeam" });

    // Assert
    expect(types(out)).toEqual(["admin.rejected"]);
    expect(core.view().teams.map((t) => t.id)).toEqual(["t1", "t2", "t3", "t4", "t5"]);
    expect(core.view().version).toBe(0);
  });

  it("開始すると、足したチームを含む全チームに設定の初めのコインを配る", () => {
    // Arrange
    const { core } = createRoom();
    const go = hostGo(core, joinAsHost(core, "司会", "t1"));
    go({ kind: "updateSettings", settings: { initialCoins: 1500 } });
    go({ kind: "addTeam" });

    // Act
    const out = go({ kind: "startGame" });

    // Assert
    expect(types(out)).toEqual(["room.snapshot", "admin.accepted"]);
    expect(coinsOf(core.view())).toEqual({ t1: 1500, t2: 1500, t3: 1500, t4: 1500 });
  });

  it.for<{ name: string; action: AdminAction; bump: number }>([
    { name: "同じ歌手を選び直しても上げない", action: { kind: "changeArtist", artistId: "artist-a" }, bump: 0 },
    { name: "歌手を変えたら上げる", action: { kind: "changeArtist", artistId: "artist-b" }, bump: 1 },
    { name: "局面が変わったら上げる", action: { kind: "showTitle", songId: "a1" }, bump: 1 },
  ])("版番号は局面か歌手が変わったときだけ上がる: $name", ({ action, bump }) => {
    // Arrange
    const { core, go } = startedRoom();
    const { version } = core.view();

    // Act
    go(action);

    // Assert
    expect(core.view().version).toBe(version + bump);
  });

  it("開始後は参加を断る", () => {
    // Arrange
    const { core } = startedRoom();

    // Act
    const joined = core.join({ nickname: "あとから", teamId: "t1" });

    // Assert
    expect(joined).toEqual({ error: "started" });
  });

  it("開始後の名前の変更は、本人に今の局面を返して断る", () => {
    // Arrange
    const { core, alice } = startedRoom();
    const before = JSON.stringify(core.view());

    // Act
    const out = core.handle(alice, { type: "member.update", nickname: "改名" });

    // Assert
    expect(out).toEqual([{ to: { memberId: alice }, message: expect.objectContaining({ type: "room.snapshot" }) }]);
    expect(JSON.stringify(core.view())).toBe(before);
  });

  it("開始後はロビーの操作（チームの追加）を断る", () => {
    // Arrange
    const { core, go } = startedRoom();
    const before = JSON.stringify(core.view());

    // Act
    const out = go({ kind: "addTeam" });

    // Assert
    expect(types(out)).toEqual(["admin.rejected"]);
    expect(JSON.stringify(core.view())).toBe(before);
  });

  it("開始後も、参加した人の参加証は使える", () => {
    // Arrange
    const { core, alice } = startedRoom();

    // Act
    const authenticated = core.authenticate(alice, "id2");

    // Assert
    expect(authenticated).toBe(true);
  });
});

describe("1曲の流れ", () => {
  it("曲名を出すと、全員に局面を配り、司会者に受け付けたことを返す", () => {
    // Arrange
    const { core, alice, go } = startedRoom();

    // Act
    const out = go({ kind: "showTitle", songId: "a1" });

    // Assert
    expect(out).toEqual([
      { to: "all", message: expect.objectContaining({ type: "room.snapshot" }) },
      { to: { memberId: alice }, message: { type: "admin.accepted" } },
    ]);
    expect(core.view()).toMatchObject({ phase: "titleShown", songId: "a1", played: 0, deadline: null });
  });

  it("曲名表示のあいだは賭けを断る", () => {
    // Arrange
    const { core, alice, go } = startedRoom();
    go({ kind: "showTitle", songId: "a1" });

    // Act
    const out = core.handle(alice, place("x:1", "a-summer", 100));

    // Assert
    expect(types(out)).toEqual(["bet.rejected"]);
  });

  it("BETスタートで締切時刻を決め、猶予を足した時刻にアラームを掛ける", () => {
    // Arrange: 制限時間 20秒
    const { core, clock, go } = startedRoom({ ...DEFAULT_SETTINGS, betSeconds: 20 });
    go({ kind: "showTitle", songId: "a1" });
    const startedAt = clock.now;

    // Act
    go({ kind: "betStart" });

    // Assert
    expect(core.view()).toMatchObject({ phase: "betting", deadline: startedAt + 20_000 });
    expect(core.alarmAt()).toBe(startedAt + 20_000 + GRACE_MS);
  });

  it("置いたチップを全員に知らせ、チームの残高を減らす", () => {
    // Arrange
    const { core, alice } = bettingRoom();

    // Act
    const out = core.handle(alice, place(`${alice}:1`, "a-summer", 100));

    // Assert
    expect(out).toEqual([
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
  });

  it("曲の盤面にないワードには置けない", () => {
    // Arrange
    const { core, bob } = bettingRoom();

    // Act
    const out = core.handle(bob, place(`${bob}:2`, "a-sky", 10));

    // Assert
    expect(out).toEqual([
      { to: { memberId: bob }, message: { type: "bet.rejected", opId: `${bob}:2`, reason: "invalid" } },
    ]);
  });

  it("締切時刻 + 猶予より前のアラームでは締めない", () => {
    // Arrange
    const { core, clock } = bettingRoom();
    clock.now = core.alarmAt()! - 1;

    // Act
    const out = core.deadline();

    // Assert
    expect(out).toEqual([]);
    expect(core.view().phase).toBe("betting");
  });

  it("締切時刻 + 猶予のアラームで締めて全員に知らせ、アラームを外す", () => {
    // Arrange
    const { core, clock } = bettingRoom();
    clock.now = core.alarmAt()!;

    // Act
    const out = core.deadline();

    // Assert
    expect(types(out)).toEqual(["room.snapshot"]);
    expect(core.view()).toMatchObject({ phase: "locked", deadline: null });
    expect(core.alarmAt()).toBeNull();
  });

  it("締めたあとのアラームでは何もしない", () => {
    // Arrange
    const room = bettingRoom();
    lock(room);

    // Act
    const out = room.core.deadline();

    // Assert
    expect(out).toEqual([]);
  });

  it("開示で当たったチームに払い戻し、流した曲に数える", () => {
    // Arrange
    const room = lockedRoom([
      // 100 × 2.2 = 220
      ["alice", "a:1", "a-summer", 100],
      // 50 × 14 = 700
      ["alice", "a:2", "a-bike", 50],
      // 外れ
      ["bob", "b:1", "a-tears", 500],
    ]);

    // Act
    room.go({ kind: "reveal" });

    // Assert
    const view = room.core.view();

    expect(view).toMatchObject({
      phase: "revealed",
      played: 1,
      playedSongIds: ["a1"],
      answers: ["a-summer", "a-bike"],
    });
    expect(coinsOf(view)).toEqual({ t1: 1000 - 150 + 920, t2: 500, t3: 1000 });
    expect(view.bets).toHaveLength(3);
  });

  it("端末に渡すデータセットに答えはない", () => {
    // Arrange
    const { core } = bettingRoom();

    // Act
    const data = core.data();

    // Assert
    expect(data).toEqual({ type: "room.data", datasets: datasets.map((each) => withoutAnswers(each)) });
    expect(JSON.stringify(data)).not.toContain('a-summer","a-bike');
  });

  it.for<{ name: string; arrange: (room: ReturnType<typeof bettingRoom>) => void; answers: string[] | null }>([
    { name: "受付中は載せない", arrange: asIs, answers: null },
    {
      name: "締め切っても載せない",
      arrange: (room) => {
        lock(room);
      },
      answers: null,
    },
    {
      name: "開示で載せる",
      arrange: (room) => {
        lock(room);
        room.go({ kind: "reveal" });
      },
      answers: ["a-summer", "a-bike"],
    },
    {
      name: "開示の取り消しで消す",
      arrange: (room) => {
        lock(room);
        room.go({ kind: "reveal" });
        room.go({ kind: "undo" });
      },
      answers: null,
    },
    {
      name: "次の曲で消す",
      arrange: (room) => {
        lock(room);
        room.go({ kind: "reveal" });
        room.go({ kind: "nextSong", songId: "a2" });
      },
      answers: null,
    },
  ])("正解ワードは開示の局面でだけ載せる: $name", ({ arrange, answers }) => {
    // Arrange
    const room = bettingRoom();
    arrange(room);

    // Act
    const view = room.core.view();

    // Assert
    expect(view.answers).toEqual(answers);
  });

  it("締切時刻から3秒の猶予のうちに届いた賭けは受け付ける", () => {
    // Arrange
    const { core, clock, alice } = bettingRoom();
    clock.now = core.view().deadline! + GRACE_MS - 1;

    // Act
    const out = core.handle(alice, place("a:1", "a-summer", 10));

    // Assert
    expect(types(out)).toEqual(["bet.applied"]);
  });

  /** 猶予のうちに1枚受け付け、猶予を過ぎてからもう1枚届いた。 */
  function lateBet() {
    const room = bettingRoom();
    const deadline = room.core.view().deadline!;
    room.clock.now = deadline + GRACE_MS - 1;
    room.core.handle(room.alice, place("a:1", "a-summer", 10));
    room.clock.now = deadline + GRACE_MS;
    return { ...room, out: room.core.handle(room.alice, place("a:2", "a-summer", 10)) };
  }

  it("猶予を過ぎて届いた賭けは、締めてから却下する", () => {
    // Act
    const { core, alice, out } = lateBet();

    // Assert
    expect(out).toEqual([
      { to: "all", message: expect.objectContaining({ type: "room.snapshot" }) },
      { to: { memberId: alice }, message: { type: "bet.rejected", opId: "a:2", reason: "closed" } },
    ]);
    expect(core.view()).toMatchObject({ phase: "locked", bets: [expect.objectContaining({ opId: "a:1" })] });
  });

  it("賭けで締めたあとにアラームが来ても、二度は締めない", () => {
    // Arrange
    const { core } = lateBet();

    // Act
    const out = core.deadline();

    // Assert
    expect(out).toEqual([]);
  });

  it("同じチームの2人が同時に置いて残高を超えたら、後から届いた方を却下する", () => {
    // Arrange
    const { core } = createRoom({ ...DEFAULT_SETTINGS, initialCoins: 500 });
    const a = joinAsHost(core, "A", "t1");
    const b = joinAs(core, "B", "t1");
    const go = hostGo(core, a);
    go({ kind: "startGame" });
    go({ kind: "changeArtist", artistId: "artist-b" });
    go({ kind: "showTitle", songId: "b1" });
    go({ kind: "betStart" });
    core.handle(a, place("a:1", "b-love", 500));

    // Act
    const out = core.handle(b, place("b:1", "b-star", 10));

    // Assert
    expect(out).toEqual([
      { to: { memberId: b }, message: { type: "bet.rejected", opId: "b:1", reason: "insufficient" } },
    ]);
    expect(core.view().teams[0]!.coins).toBe(0);
    expect(core.view().bets).toHaveLength(1);
  });

  /** アリスが夏に 100、涙に 50 を置いた受付中のルーム。 */
  function twoChips() {
    const room = bettingRoom();
    room.core.handle(room.alice, place("a:1", "a-summer", 100));
    room.core.handle(room.alice, place("a:2", "a-tears", 50));
    return room;
  }

  it("ほかの人のチップは外せない（notYours）", () => {
    // Arrange
    const { core, bob } = twoChips();

    // Act
    const out = core.handle(bob, undoChip("b:1", "a:2"));

    // Assert
    expect(out).toEqual([
      { to: { memberId: bob }, message: { type: "bet.rejected", opId: "b:1", reason: "notYours" } },
    ]);
  });

  it("自分の端末のチップを外すと、全員に知らせて残高を戻す", () => {
    // Arrange
    const { core, alice } = twoChips();

    // Act
    const out = core.handle(alice, undoChip("a:3", "a:2"));

    // Assert
    expect(out).toEqual([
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
  });

  it("ほかのチームのチップが先に置かれていても、外したチップのチームと、そのチームの残高を知らせる", () => {
    // Arrange: ボブ（t2）が先に置き、アリス（t1）があとから置いた
    const { core, alice, bob } = bettingRoom();
    core.handle(bob, place("b:1", "a-tears", 50));
    core.handle(alice, place("a:1", "a-summer", 100));

    // Act
    const out = core.handle(alice, undoChip("a:2", "a:1"));

    // Assert
    expect(out).toEqual([
      {
        to: "all",
        message: {
          type: "bet.applied",
          op: { kind: "undo", opId: "a:2", target: "a:1" },
          teamId: "t1",
          coins: 1000,
          demo: false,
        },
      },
    ]);
  });

  it("外したチップはもう外せない（invalid）", () => {
    // Arrange
    const { core, alice } = twoChips();
    core.handle(alice, undoChip("a:3", "a:2"));

    // Act
    const out = core.handle(alice, undoChip("a:4", "a:2"));

    // Assert
    expect(out.at(-1)!.message).toMatchObject({ type: "bet.rejected", reason: "invalid" });
  });

  it("締め切ったあとは外せない（closed）", () => {
    // Arrange
    const room = twoChips();
    lock(room);

    // Act
    const out = room.core.handle(room.alice, undoChip("a:5", "a:1"));

    // Assert
    expect(out.at(-1)!.message).toMatchObject({ type: "bet.rejected", reason: "closed" });
    expect(room.core.view().bets.map((b) => b.opId)).toEqual(["a:1", "a:2"]);
  });

  it("置いたチップと同じ操作番号がまた届いたら二重に置かず、同じ結果を送った端末にだけ返す", () => {
    // Arrange
    const { core, alice } = bettingRoom();
    const first = core.handle(alice, place("a:1", "a-summer", 100));

    // Act
    const again = core.handle(alice, place("a:1", "a-summer", 100));

    // Assert
    expect(again).toEqual([{ to: { memberId: alice }, message: first[0]!.message }]);
    expect(core.view().teams[0]!.coins).toBe(900);
    expect(core.view().bets).toHaveLength(1);
  });

  it("ほかの端末が同じ操作番号を使っても、置かせない", () => {
    // Arrange
    const { core, alice, bob } = bettingRoom();
    core.handle(alice, place("a:1", "a-summer", 100));

    // Act
    const out = core.handle(bob, place("a:1", "a-summer", 100));

    // Assert
    expect(out.at(-1)!.message).toMatchObject({ type: "bet.rejected", reason: "invalid" });
    expect(coinsOf(core.view())).toMatchObject({ t1: 900, t2: 1000 });
    expect(core.view().bets).toHaveLength(1);
  });

  describe("取り消しの送り直し（同じ操作番号は1回だけ）", () => {
    /** アリスが夏に 100、涙に 50 を置き、涙の 50 を取り消し（a:3）で外した受付中のルーム。`first` はその返事。 */
    function undoneOnce() {
      const room = twoChips();
      const first = room.core.handle(room.alice, undoChip("a:3", "a:2"));
      return { ...room, first };
    }

    it("同じ操作番号の取り消しがまた届いたら外し直さず、同じ結果を送った端末にだけ返し、書かない", () => {
      // Arrange
      const { core, alice, first } = undoneOnce();
      core.save();

      // Act
      const again = core.handle(alice, undoChip("a:3", "a:2"));

      // Assert
      expect(again).toEqual([{ to: { memberId: alice }, message: first[0]!.message }]);
      expect(core.view().bets.map((b) => b.opId)).toEqual(["a:1"]);
      expect(coinsOf(core.view())).toMatchObject({ t1: 900 });
      expect(core.dirty).toBe(false);
    });

    it("ほかの操作番号の取り消しは、また外す", () => {
      // Arrange
      const { core, alice } = undoneOnce();

      // Act
      const out = core.handle(alice, undoChip("a:4", "a:1"));

      // Assert
      expect(out).toEqual([
        {
          to: "all",
          message: {
            type: "bet.applied",
            op: { kind: "undo", opId: "a:4", target: "a:1" },
            teamId: "t1",
            coins: 1000,
            demo: false,
          },
        },
      ]);
      expect(core.view().bets).toEqual([]);
    });

    it("ほかの人が同じ操作番号で取り消しを送っても、外さずに断る（invalid）", () => {
      // Arrange
      const { core, bob } = undoneOnce();
      core.handle(bob, place("b:1", "a-bike", 10));

      // Act
      const out = core.handle(bob, undoChip("a:3", "b:1"));

      // Assert
      expect(out).toEqual([
        { to: { memberId: bob }, message: { type: "bet.rejected", opId: "a:3", reason: "invalid" } },
      ]);
      expect(core.view().bets.map((b) => b.opId)).toEqual(["a:1", "b:1"]);
    });

    it("休止から戻したあとに届いても、外し直さず同じ結果を返す", () => {
      // Arrange
      const room = undoneOnce();
      const restored = restoreFrom(room, stored(room.core));

      // Act
      const again = restored.handle(room.alice, undoChip("a:3", "a:2"));

      // Assert
      expect(again).toEqual([{ to: { memberId: room.alice }, message: room.first[0]!.message }]);
      expect(restored.view().bets.map((b) => b.opId)).toEqual(["a:1"]);
    });

    it("取り消しの記録はその曲の分だけで、次の曲では同じ操作番号の取り消しも受け付ける", () => {
      // Arrange: 曲A1 で a:3 の取り消しを受け付けたあと、開示して曲A2 に進み、アリスが 1 枚置いた
      const room = undoneOnce();
      lock(room);
      room.go({ kind: "reveal" });
      room.go({ kind: "nextSong", songId: "a2" });
      room.go({ kind: "betStart" });
      room.core.handle(room.alice, place("a:5", "a-sky", 10));

      // Act
      const out = room.core.handle(room.alice, undoChip("a:3", "a:5"));

      // Assert
      expect(out).toMatchObject([{ to: "all", message: { op: { kind: "undo", opId: "a:3", target: "a:5" } } }]);
      expect(room.core.view().bets).toEqual([]);
    });

    it("中断したあとの曲でも、同じ操作番号の取り消しを受け付ける（記録は中断で消える）", () => {
      // Arrange: 中断して曲名表示に戻り、もう一度 BETスタートしてアリスが 1 枚置いた
      const room = undoneOnce();
      room.go({ kind: "abort" });
      room.go({ kind: "betStart" });
      room.core.handle(room.alice, place("a:5", "a-bike", 10));

      // Act
      const out = room.core.handle(room.alice, undoChip("a:3", "a:5"));

      // Assert
      expect(out).toMatchObject([{ to: "all", message: { op: { kind: "undo", opId: "a:3", target: "a:5" } } }]);
    });

    it("デモの中でも、同じ操作番号の取り消しは外し直さず、同じ結果を返す（デモをやり直すと記録は消える）", () => {
      // Arrange: ロビーで開いたデモで、アリスが 2 枚置いて 1 枚を取り消した
      const { core, alice, go } = lobbyRoom();
      go({ kind: "demoStart" });
      core.handle(alice, place("d:1", "d1", 100));
      core.handle(alice, place("d:2", "d1", 500));
      const first = core.handle(alice, undoChip("d:3", "d:2"));

      // Act
      const again = core.handle(alice, undoChip("d:3", "d:2"));
      go({ kind: "demoReveal" });
      go({ kind: "demoRetry" });
      core.handle(alice, place("d:4", "d1", 10));
      const retried = core.handle(alice, undoChip("d:3", "d:4"));

      // Assert
      expect(first).toMatchObject([{ to: "all", message: { demo: true, coins: 900 } }]);
      expect(again).toEqual([{ to: { memberId: alice }, message: first[0]!.message }]);
      expect(retried).toMatchObject([{ to: "all", message: { op: { kind: "undo", target: "d:4" }, demo: true } }]);
    });

    it("取り消しと同じ操作番号で置こうとしたら、置かずに取り消しの結果を返す（操作番号は1つの操作を指す）", () => {
      // Arrange
      const { core, alice, first } = undoneOnce();

      // Act
      const out = core.handle(alice, place("a:3", "a-bike", 10));

      // Assert
      expect(out).toEqual([{ to: { memberId: alice }, message: first[0]!.message }]);
      expect(core.view().bets.map((b) => b.opId)).toEqual(["a:1"]);
    });
  });

  it.for([
    { name: "受付中", locked: false },
    { name: "締め切ったあと", locked: true },
  ])("中断すると賭けを全部戻して曲名表示に戻り、ラウンドは数えない: $name", ({ locked }) => {
    // Arrange
    const room = bettingRoom();
    const titleShown = coinsOf(room.core.view());
    room.core.handle(room.alice, place("a:1", "a-summer", 500));
    room.core.handle(room.bob, place("b:1", "a-bike", 100));
    if (locked) lock(room);

    // Act
    room.go({ kind: "abort" });

    // Assert
    expect(room.core.view()).toMatchObject({
      phase: "titleShown",
      bets: [],
      deadline: null,
      played: 0,
      playedSongIds: [],
    });
    expect(coinsOf(room.core.view())).toEqual(titleShown);
  });

  /** アリスが自転車に 500、ボブが涙に 100 を置いて締めたルーム。`locked` は締めたときの表示。 */
  function lockedWithBets() {
    const room = lockedRoom([
      ["alice", "a:1", "a-bike", 500],
      ["bob", "b:1", "a-tears", 100],
    ]);
    return { ...room, locked: room.core.view() };
  }

  it("開示の取り消しで、払い戻しと流した曲の印を開示の前のとおりに戻す", () => {
    // Arrange
    const { core, go, locked } = lockedWithBets();
    go({ kind: "reveal" });

    // Act
    go({ kind: "undo" });

    // Assert
    expect(withoutVersion(core.view())).toEqual(withoutVersion(locked));
    expect(core.view().version).toBe(locked.version + 2);
  });

  it("開示を取り消してから中断すれば、その曲はなかったことになる（例外22）", () => {
    // Arrange
    const { core, go } = lockedWithBets();
    go({ kind: "reveal" });
    go({ kind: "undo" });

    // Act
    go({ kind: "abort" });

    // Assert
    expect(core.view()).toMatchObject({ phase: "titleShown", playedSongIds: [], played: 0 });
    expect(coinsOf(core.view())).toEqual({ t1: 1000, t2: 1000, t3: 1000 });
  });

  it("曲名表示の取り消しは、曲を選ぶ前の待機に戻す", () => {
    // Arrange
    const { core, go } = startedRoom();
    go({ kind: "showTitle", songId: "a1" });

    // Act
    go({ kind: "undo" });

    // Assert
    expect(core.view()).toMatchObject({ phase: "waiting", songId: null });
  });

  it("終了の取り消しは待機に戻す", () => {
    // Arrange
    const { core, go } = startedRoom();
    go({ kind: "end" });

    // Act
    go({ kind: "undo" });

    // Assert
    expect(core.view().phase).toBe("waiting");
  });

  it.for<{ name: string; arrange: (room: ReturnType<typeof bettingRoom>) => void }>([
    {
      name: "開示の取り消しのあと",
      arrange: (room) => {
        lock(room);
        room.go({ kind: "reveal" });
        room.go({ kind: "undo" });
      },
    },
    {
      name: "曲名表示の取り消しのあと",
      arrange: (room) => {
        room.go({ kind: "abort" });
        room.go({ kind: "undo" });
      },
    },
    {
      name: "終了の取り消しのあと",
      arrange: (room) => {
        room.go({ kind: "abort" });
        room.go({ kind: "undo" });
        room.go({ kind: "end" });
        room.go({ kind: "undo" });
      },
    },
  ])("取り消しは直前の1段階だけ: $name", ({ arrange }) => {
    // Arrange
    const room = bettingRoom();
    arrange(room);

    // Act
    const out = room.go({ kind: "undo" });

    // Assert
    expect(out[0]!.message).toMatchObject({ type: "admin.rejected", reason: "invalid" });
  });

  /** 初めのコイン 500 をアリスのチームが外して、残高が0になった開示のあと。 */
  function broke() {
    return revealedRoom([["alice", "a:1", "a-tears", 500]], { ...DEFAULT_SETTINGS, initialCoins: 500 });
  }

  it("残高が0のチームには、次の曲名を出すときに100枚を配る", () => {
    // Arrange
    const { core, go } = broke();

    // Act
    go({ kind: "nextSong", songId: "a2" });

    // Assert
    expect(coinsOf(core.view())).toEqual({ t1: RESCUE_COINS, t2: 500, t3: 500 });
  });

  it("曲名表示の取り消しで、配った100枚も戻す", () => {
    // Arrange
    const { core, go } = broke();
    go({ kind: "nextSong", songId: "a2" });

    // Act
    go({ kind: "undo" });

    // Assert
    expect(core.view()).toMatchObject({ phase: "waiting", songId: null });
    expect(coinsOf(core.view())).toEqual({ t1: 0, t2: 500, t3: 500 });
  });

  it("取り消したあとにまた曲名を出せば、また配る", () => {
    // Arrange
    const { core, go } = broke();
    go({ kind: "nextSong", songId: "a2" });
    go({ kind: "undo" });

    // Act
    go({ kind: "showTitle", songId: "a2" });

    // Assert
    expect(core.view().teams[0]!.coins).toBe(RESCUE_COINS);
  });

  it("司会者が2つの端末から同じ操作を同時に押したら、後の1回は stale で却下する", () => {
    // Arrange
    const { core, alice } = startedRoom();
    const message = admin(core, { kind: "showTitle", songId: "a1" });
    core.handle(alice, message);

    // Act
    const out = core.handle(alice, message);

    // Assert
    expect(out).toEqual([
      { to: { memberId: alice }, message: { type: "admin.rejected", version: core.view().version, reason: "stale" } },
    ]);
  });

  it("答えの開示を2回同時に押しても、点数は二重に入らない（例外19）", () => {
    // Arrange
    const { core, alice } = lockedRoom([["alice", "a:1", "a-summer", 100]]);
    const reveal = admin(core, { kind: "reveal" });
    core.handle(alice, reveal);
    const coins = coinsOf(core.view());

    // Act
    const out = core.handle(alice, reveal);

    // Assert
    expect(out[0]!.message).toMatchObject({ type: "admin.rejected", reason: "stale" });
    expect(coinsOf(core.view())).toEqual(coins);
  });

  /** 6曲を持つ歌手（歌手S）で、設定の曲数（5曲）を流し終えたルーム。 */
  function allPlayed() {
    const room = startedRoom({ ...DEFAULT_SETTINGS, songCount: 5 }, artistSix.artist.id, [artistSix]);
    for (const song of artistSix.songs.slice(0, 5)) playSong(room, song.id);
    return { ...room, unplayed: artistSix.songs[5]!.id };
  }

  it.for<{ name: string; arrange: () => { go: (action: AdminAction) => unknown }; action: AdminAction }>([
    {
      name: "歌手を選んでいない",
      arrange: () => {
        const room = lobbyRoom();
        room.go({ kind: "startGame" });
        return room;
      },
      action: { kind: "showTitle", songId: "a1" },
    },
    { name: "ない歌手は選べない", arrange: () => startedRoom(), action: { kind: "changeArtist", artistId: "nobody" } },
    { name: "選んだのと別の歌手の曲", arrange: () => startedRoom(), action: { kind: "showTitle", songId: "b1" } },
    {
      name: "流した曲",
      arrange: () => {
        const room = startedRoom();
        playSong(room, "a1");
        return room;
      },
      action: { kind: "nextSong", songId: "a1" },
    },
    {
      name: "曲数が残っているのに最終結果",
      arrange: () => {
        const room = startedRoom();
        playSong(room, "a1");
        return room;
      },
      action: { kind: "final" },
    },
  ])("曲名を出せるのは、選んだ歌手のまだ流していない曲で、曲数が残っているときだけ: $name", ({ arrange, action }) => {
    // Arrange
    const room = arrange();

    // Act
    const out = room.go(action) as ReturnType<RoomCore["handle"]>;

    // Assert
    expect(types(out)).toEqual(["admin.rejected"]);
  });

  it("設定の曲数を流し終えたら、まだ流していない曲でも出せない", () => {
    // Arrange
    const { go, unplayed } = allPlayed();

    // Act
    const out = go({ kind: "nextSong", songId: unplayed });

    // Assert
    expect(types(out)).toEqual(["admin.rejected"]);
  });

  it("設定の曲数を流し終えたら、最終結果へ進める", () => {
    // Arrange
    const { core, go } = allPlayed();

    // Act
    go({ kind: "final" });

    // Assert
    expect(core.view()).toMatchObject({ phase: "finished", played: 5 });
  });

  it("最終結果を取り消して待機に戻っても、曲数を流し終えたので曲名を出せない", () => {
    // Arrange
    const { go, unplayed } = allPlayed();
    go({ kind: "final" });
    go({ kind: "undo" });

    // Act
    const out = go({ kind: "showTitle", songId: unplayed });

    // Assert
    expect(types(out)).toEqual(["admin.rejected"]);
  });
});

describe("流した曲は歌手ごとに覚える", () => {
  // 曲の ID はデータセットの中でだけ重ならない（歌手S と歌手W は、どちらも s001 を持つ）。
  // ほかの歌手の同じ ID の曲は、まだ流していない曲として出せる

  /** 1人目の歌手（歌手S）で、2人目の歌手（歌手W）にも同じ ID がある曲を開示まで流したルーム。 */
  function playedSharedId() {
    const [first, second] = [artistSix, artistTwin];
    const shared = first.songs.find((song) => second.songs.some((other) => other.id === song.id))!;
    const room = startedRoom(DEFAULT_SETTINGS, first.artist.id, [first, second]);
    playSong(room, shared.id);
    return { ...room, first: first.artist.id, second: second.artist.id, songId: shared.id };
  }

  it("歌手を替えれば、流した曲と同じ ID の曲を出せる", () => {
    // Arrange
    const { core, go, second, songId } = playedSharedId();
    go({ kind: "changeArtist", artistId: second });

    // Act
    const out = go({ kind: "showTitle", songId });

    // Assert
    expect(out.at(-1)!.message).toEqual({ type: "admin.accepted" });
    expect(core.view()).toMatchObject({ phase: "titleShown", artistId: second, songId });
  });

  it("流した曲は、歌手を替えたあとも、歌手と曲の組で局面に残る（その歌手の曲だけの一覧からは消える）", () => {
    // Arrange
    const { core, go, first, second, songId } = playedSharedId();

    // Act
    go({ kind: "changeArtist", artistId: second });

    // Assert
    expect(core.view()).toMatchObject({
      artistId: second,
      playedSongIds: [],
      playedSongs: [{ artistId: first, songId }],
    });
  });

  it("流した歌手に戻せば、その曲はもう出せない", () => {
    // Arrange
    const { core, go, first, second, songId } = playedSharedId();
    go({ kind: "changeArtist", artistId: second });
    go({ kind: "changeArtist", artistId: first });

    // Act
    const out = go({ kind: "showTitle", songId });

    // Assert
    expect(out.at(-1)!.message).toMatchObject({ type: "admin.rejected", reason: "invalid" });
    expect(core.view()).toMatchObject({ phase: "waiting", artistId: first });
  });
});

describe("最終結果ともう一度", () => {
  /** 2曲を流したルーム。1曲目はボブの自転車（+130）、2曲目は2人とも涙（+320、同じ値は先の方）。 */
  function twoSongs() {
    const room = startedRoom({ ...DEFAULT_SETTINGS, songCount: 5 });
    const { alice, bob } = room;
    playSong(room, "a1", [
      // +120
      [alice, "a:1", "a-summer", 100],
      // +130
      [bob, "b:1", "a-bike", 10],
    ]);
    playSong(room, "a2", [
      // +320
      [alice, "a:2", "a-tears", 100],
      // +320（同じ値は先の方）
      [bob, "b:2", "a-tears", 100],
    ]);
    return room;
  }

  it("終了すると、最高配当ワードと1曲でいちばん増えたチームを出す", () => {
    // Arrange
    const { core, go } = twoSongs();

    // Act
    go({ kind: "end" });

    // Assert
    expect(core.view().final).toEqual({
      bestHits: [{ teamId: "t2", artistId: "artist-a", wordId: "a-bike", odds: 14 }],
      bestRound: { teamId: "t1", delta: 320, round: 2 },
    });
    expect(core.view()).toMatchObject({ phase: "finished", songId: null, bets: [], playedSongIds: ["a1", "a2"] });
  });

  it("1曲で2つのワードを当てたら、あとから置いた低いオッズではなく、高いオッズのほうを最高配当にする", () => {
    // Arrange: 曲A1 の答えは自転車（14倍）と夏（2.2倍）。アリスが自転車に先に、ボブが夏にあとから置いた
    const room = startedRoom({ ...DEFAULT_SETTINGS, songCount: 5 });
    playSong(room, "a1", [
      [room.alice, "a:1", "a-bike", 10],
      [room.bob, "b:1", "a-summer", 100],
    ]);

    // Act
    room.go({ kind: "end" });

    // Assert
    expect(room.core.view().final?.bestHits).toEqual([
      { teamId: "t1", artistId: "artist-a", wordId: "a-bike", odds: 14 },
    ]);
  });

  /** 歌手T の待機の局面（曲は5曲まで）。 */
  const tieRoom = () => startedRoom({ ...DEFAULT_SETTINGS, songCount: 5 }, "artist-tie", [...datasets, artistTie]);

  it("同じ曲で2チームが同じワードの最高配当を当てたら、両方のチームを、置いた順ではなくチームの並び順で出す", () => {
    // Arrange: 曲T1 の海（5倍）に、ボブ（t2）が先に、アリス（t1）があとから置いた
    const room = tieRoom();
    playSong(room, "tie1", [
      [room.bob, "b:1", "t-sea", 10],
      [room.alice, "a:1", "t-sea", 500],
    ]);

    // Act
    room.go({ kind: "end" });

    // Assert
    expect(room.core.view().final?.bestHits).toEqual([
      { teamId: "t1", artistId: "artist-tie", wordId: "t-sea", odds: 5 },
      { teamId: "t2", artistId: "artist-tie", wordId: "t-sea", odds: 5 },
    ]);
  });

  it("同じ曲で同じオッズの別のワードを当てたら、ワードをデータセットの並びで、どちらも出す（低いオッズの当たりと、同じ組の2枚目は出さない）", () => {
    // Arrange: 曲T1 の答えは 空（2倍）、海（5倍）、月（5倍）の順。アリスが海に2枚と空に、ボブが月と外れの雨（8倍）に置いた
    const room = tieRoom();
    playSong(room, "tie1", [
      [room.alice, "a:1", "t-sea", 10],
      [room.alice, "a:2", "t-sea", 50],
      [room.alice, "a:3", "t-sky", 500],
      [room.bob, "b:1", "t-moon", 10],
      [room.bob, "b:2", "t-rain", 10],
    ]);

    // Act
    room.go({ kind: "end" });

    // Assert
    expect(room.core.view().final?.bestHits).toEqual([
      { teamId: "t2", artistId: "artist-tie", wordId: "t-moon", odds: 5 },
      { teamId: "t1", artistId: "artist-tie", wordId: "t-sea", odds: 5 },
    ]);
  });

  it("5チームがみな同じワードで最高配当を当てたら、5チームをみな出す", () => {
    // Arrange: 5チームに1人ずつ入り、みな曲T1 の月（5倍）に置いた
    const room = createRoom({ ...DEFAULT_SETTINGS, songCount: 5 }, [...datasets, artistTie]);
    const host = joinAsHost(room.core, "m1", "t1");
    const go = hostGo(room.core, host);
    for (let n = 4; n <= 5; n++) go({ kind: "addTeam" });
    const members = [host, ...Array.from({ length: 4 }, (_, i) => joinAs(room.core, `m${i + 2}`, `t${i + 2}`))];
    go({ kind: "startGame" });
    go({ kind: "changeArtist", artistId: "artist-tie" });
    playSong(
      { ...room, go },
      "tie1",
      members.map((member, i) => [member, `o:${i}`, "t-moon", 10] as const),
    );

    // Act
    go({ kind: "end" });

    // Assert
    expect(room.core.view().final?.bestHits.map((hit) => [hit.teamId, hit.wordId])).toEqual(
      Array.from({ length: 5 }, (_, i) => [`t${i + 1}`, "t-moon"]),
    );
  });

  it("あとの曲で同じオッズを当てても、先の曲の最高配当のまま（あとの曲のチームは足さない）", () => {
    // Arrange: 曲T1 でアリスが海（5倍）、曲T2 でボブが海（5倍）を当てた
    const room = tieRoom();
    playSong(room, "tie1", [[room.alice, "a:1", "t-sea", 10]]);
    playSong(room, "tie2", [[room.bob, "b:1", "t-sea", 10]]);

    // Act
    room.go({ kind: "end" });

    // Assert
    expect(room.core.view().final?.bestHits).toEqual([
      { teamId: "t1", artistId: "artist-tie", wordId: "t-sea", odds: 5 },
    ]);
  });

  it("もう一度遊ぶとロビーに戻り、メンバーは残る", () => {
    // Arrange
    const { core, go } = twoSongs();
    go({ kind: "end" });

    // Act
    go({ kind: "playAgain" });

    // Assert
    expect(core.view()).toMatchObject({ phase: "lobby", final: null });
    expect(core.view().members).toHaveLength(2);
  });

  it("もう一度のロビーにも参加できる", () => {
    // Arrange
    const { core, go } = twoSongs();
    go({ kind: "end" });
    go({ kind: "playAgain" });

    // Act
    const joined = core.join({ nickname: "新入り", teamId: "t3" });

    // Assert
    expect(joined).toHaveProperty("pass");
  });

  it("もう一度開始すると、流した曲とコインを初めに戻し、歌手は残す", () => {
    // Arrange
    const { core, go } = twoSongs();
    go({ kind: "end" });
    go({ kind: "playAgain" });

    // Act
    go({ kind: "startGame" });

    // Assert
    expect(core.view()).toMatchObject({ phase: "waiting", playedSongIds: [], played: 0, artistId: "artist-a" });
    expect(coinsOf(core.view())).toEqual({ t1: 1000, t2: 1000, t3: 1000 });
  });

  it("何も当たらずに終えると、最終結果の記録は空", () => {
    // Arrange
    const { core, go } = startedRoom();

    // Act
    go({ kind: "end" });

    // Assert
    expect(core.view().final).toEqual({ bestHits: [], bestRound: null });
  });

  it("増えたチームのない曲だけで終えると、1曲でいちばん増えたチームはない（減ったチームと、差し引き0のチームは出さない）", () => {
    // Arrange: 曲A1 の答えは夏と自転車。アリスは涙に置いて外し（-100）、ボブは自転車の当たり（140）と外れの合計 140 で差し引き 0
    const room = startedRoom({ ...DEFAULT_SETTINGS, songCount: 5 });
    playSong(room, "a1", [
      [room.alice, "a:1", "a-tears", 100],
      [room.bob, "b:1", "a-bike", 10],
      [room.bob, "b:2", "a-tears", 100],
      [room.bob, "b:3", "a-tears", 10],
      [room.bob, "b:4", "a-tears", 10],
      [room.bob, "b:5", "a-tears", 10],
    ]);

    // Act
    room.go({ kind: "end" });

    // Assert
    expect(room.core.view().final).toEqual({
      bestHits: [{ teamId: "t2", artistId: "artist-a", wordId: "a-bike", odds: 14 }],
      bestRound: null,
    });
  });

  it("閉じても最終結果は残す", () => {
    // Arrange
    const { core, go } = startedRoom();
    go({ kind: "end" });

    // Act
    go({ kind: "close" });

    // Assert
    expect(core.view()).toMatchObject({ phase: "closed", final: { bestHits: [], bestRound: null } });
  });

  it.for<{ name: string; message: (room: ReturnType<typeof startedRoom>) => ClientMessage; rejected: string }>([
    { name: "取り消し", message: ({ core }) => admin(core, { kind: "undo" }), rejected: "admin.rejected" },
    { name: "もう一度", message: ({ core }) => admin(core, { kind: "playAgain" }), rejected: "admin.rejected" },
    { name: "デモ", message: ({ core }) => admin(core, { kind: "demoStart" }), rejected: "admin.rejected" },
    { name: "賭け", message: () => place("a:1", "a-summer", 10), rejected: "bet.rejected" },
  ])("閉じたルームは何も受け付けない: $name", ({ message, rejected }) => {
    // Arrange
    const room = startedRoom();
    room.go({ kind: "end" });
    room.go({ kind: "close" });

    // Act
    const out = room.core.handle(room.alice, message(room));

    // Assert
    expect(types(out)).toEqual([rejected]);
  });
});

describe("デモ（開示から入る）", () => {
  /** アリスが夏に 100 を置いて開示したルーム。`main` はデモを開く前の本番の表示。 */
  function revealed() {
    const room = revealedRoom([["alice", "a:1", "a-summer", 100]]);
    return { ...room, main: mainOf(room.core) };
  }

  /** さらにデモを開き、アリスが「きみ」に 500 を置いた。 */
  function practicing() {
    const room = revealed();
    room.go({ kind: "demoStart" });
    room.core.handle(room.alice, place("d:1", "d1", 500));
    return room;
  }

  it("デモを開くと練習用のコインと空の台帳を配り、本番は変えない", () => {
    // Arrange
    const { core, go, main } = revealed();

    // Act
    go({ kind: "demoStart" });

    // Assert
    expect(core.view().demo).toEqual({ phase: "practicing", coins: { t1: 1000, t2: 1000, t3: 1000 }, bets: [] });
    expect(mainOf(core)).toBe(main);
  });

  it("デモの賭けは練習用のコインで置いて全員に知らせ、本番は変えない", () => {
    // Arrange
    const { core, alice, go, main } = revealed();
    go({ kind: "demoStart" });

    // Act
    const out = core.handle(alice, place("d:1", "d1", 500));

    // Assert
    expect(out).toEqual([
      { to: "all", message: expect.objectContaining({ type: "bet.applied", coins: 500, demo: true }) },
    ]);
    expect(mainOf(core)).toBe(main);
  });

  it("デモのチップも外せる", () => {
    // Arrange
    const { core, bob } = practicing();
    core.handle(bob, place("d:2", "d8", 100));

    // Act
    core.handle(bob, undoChip("d:3", "d:2"));

    // Assert
    expect(core.view().demo).toMatchObject({ coins: { t2: 1000 }, bets: [expect.objectContaining({ opId: "d:1" })] });
  });

  it("デモでは本番のワードに置けない", () => {
    // Arrange
    const { core, bob } = practicing();

    // Act
    const out = core.handle(bob, place("d:4", "a-summer", 10));

    // Assert
    expect(out.at(-1)!.message).toMatchObject({ type: "bet.rejected", reason: "invalid" });
  });

  it("デモの開示で練習のコインを払い戻し（きみ 500 × 2 = 1000）、本番は変えない", () => {
    // Arrange
    const { core, go, main } = practicing();

    // Act
    go({ kind: "demoReveal" });

    // Assert
    expect(core.view().demo).toMatchObject({ phase: "practiceRevealed", coins: { t1: 1500, t2: 1000, t3: 1000 } });
    expect(mainOf(core)).toBe(main);
  });

  it("デモの開示のあとは置けない", () => {
    // Arrange
    const { core, alice, go } = practicing();
    go({ kind: "demoReveal" });

    // Act
    const out = core.handle(alice, place("d:5", "d1", 10));

    // Assert
    expect(out.at(-1)!.message).toMatchObject({ type: "bet.rejected", reason: "closed" });
  });

  it("デモのやり直しで、練習のコインと台帳を配り直す", () => {
    // Arrange
    const { core, go } = practicing();
    go({ kind: "demoReveal" });

    // Act
    go({ kind: "demoRetry" });

    // Assert
    expect(core.view().demo).toMatchObject({ phase: "practicing", coins: { t1: 1000 }, bets: [] });
  });

  it("デモを終えると本番に戻り、本番の表示は1バイトも変わらず、版番号も上がらない", () => {
    // Arrange
    const { core, go, main } = practicing();
    go({ kind: "demoReveal" });

    // Act
    go({ kind: "demoEnd" });

    // Assert
    expect(core.view().demo).toBeNull();
    expect(mainOf(core)).toBe(main);
  });

  it("デモの出入りは取り消しの1段階に数えない（例外45）", () => {
    // Arrange
    const { core, go } = practicing();
    go({ kind: "demoEnd" });

    // Act
    go({ kind: "undo" });

    // Assert
    expect(core.view().phase).toBe("locked");
  });

  /** 自転車に 100 を置いて締めたルーム（`locked` はその表示）から、開示してデモを開き、デモも開示した。 */
  function demoOverReveal() {
    const room = lockedRoom([["alice", "a:1", "a-bike", 100]]);
    const locked = room.core.view();
    room.go({ kind: "reveal" });
    room.go({ kind: "demoStart" });
    room.go({ kind: "demoReveal" });
    return { ...room, locked };
  }

  it("開示から入ったデモの中でも開示を取り消せる。デモは開いたまま、下の局面だけ受付終了に戻る（例外45）", () => {
    // Arrange
    const { core, go, locked } = demoOverReveal();
    const { demo } = core.view();

    // Act
    go({ kind: "undo" });

    // Assert
    expect(core.view()).toMatchObject({ phase: "locked", version: locked.version + 2, demo, answers: null });
    expect(coinsOf(core.view())).toEqual(coinsOf(locked));
  });

  it.for<{ kind: "reveal" | "undo" }>([{ kind: "reveal" }, { kind: "undo" }])(
    "受付終了に戻ったあとは、デモの中から本番を進めない: $kind",
    ({ kind }) => {
      // Arrange
      const { go } = demoOverReveal();
      go({ kind: "undo" });

      // Act
      const out = go({ kind });

      // Assert
      expect(types(out)).toEqual(["admin.rejected"]);
    },
  );

  it("開示を取り消しても、練習の残高と賭けはそのまま（最後のチームの残高も）", () => {
    // Arrange: 最後のチーム（t3）にキャロルが入り、開示から入ったデモで練習のチップを置いた
    const room = lobbyRoom();
    const carol = joinAs(room.core, "キャロル", "t3");
    room.go({ kind: "startGame" });
    room.go({ kind: "changeArtist", artistId: "artist-a" });
    playSong(room, "a1");
    room.go({ kind: "demoStart" });
    room.core.handle(carol, place("c:1", "d1", 100));
    const { demo } = room.core.view();

    // Act
    room.go({ kind: "undo" });

    // Assert
    expect(room.core.view().phase).toBe("locked");
    expect(room.core.view().demo).toEqual(demo);
    expect(demo?.coins.t3).toBe(DEMO_COINS - 100);
  });

  it("デモを終えたら、取り消した受付終了のまま", () => {
    // Arrange
    const { core, go, locked } = demoOverReveal();
    go({ kind: "undo" });

    // Act
    go({ kind: "demoEnd" });

    // Assert
    expect(withoutVersion(core.view())).toEqual(withoutVersion(locked));
  });

  it("デモを終えたあとは、また開示できる", () => {
    // Arrange
    const { core, go } = demoOverReveal();
    go({ kind: "undo" });
    go({ kind: "demoEnd" });

    // Act
    go({ kind: "reveal" });

    // Assert
    expect(core.view().phase).toBe("revealed");
  });
});

describe("デモ（待機とロビー）", () => {
  it.for<{ kind: "demoReveal" | "demoEnd" }>([{ kind: "demoReveal" }, { kind: "demoEnd" }])(
    "デモを開いていないときは、デモの操作を断る: $kind",
    ({ kind }) => {
      // Arrange
      const { go } = startedRoom();

      // Act
      const out = go({ kind });

      // Assert
      expect(types(out)).toEqual(["admin.rejected"]);
    },
  );

  it.for<AdminAction>([
    { kind: "showTitle", songId: "a1" },
    { kind: "end" },
    { kind: "changeArtist", artistId: "artist-b" },
    { kind: "startGame" },
    { kind: "addTeam" },
    { kind: "undo" },
    { kind: "demoStart" },
    { kind: "demoRetry" },
  ])("待機のデモ中は、本番を進める操作も局面が合わないデモの操作も断り、本番は変えない: $kind", (action) => {
    // Arrange
    const { core, go } = startedRoom();
    go({ kind: "demoStart" });
    const main = mainOf(core);

    // Act
    const out = go(action);

    // Assert
    expect(types(out)).toEqual(["admin.rejected"]);
    expect(mainOf(core)).toBe(main);
  });

  it("待機のデモ中は参加を断る", () => {
    // Arrange
    const { core, go } = startedRoom();
    go({ kind: "demoStart" });

    // Act
    const joined = core.join({ nickname: "途中", teamId: "t1" });

    // Assert
    expect(joined).toEqual({ error: "started" });
  });

  it("デモの開示は1回だけ", () => {
    // Arrange
    const { core, go } = startedRoom();
    go({ kind: "demoStart" });
    go({ kind: "demoReveal" });

    // Act
    const out = go({ kind: "demoReveal" });

    // Assert
    expect(types(out)).toEqual(["admin.rejected"]);
    expect(core.view().demo?.phase).toBe("practiceRevealed");
  });

  it("開始後のデモ中も、名前は変えられない", () => {
    // Arrange
    const { core, alice, go } = startedRoom();
    go({ kind: "demoStart" });

    // Act
    core.handle(alice, { type: "member.update", nickname: "改名" });

    // Assert
    expect(nicknameOf(core, alice)).toBe("アリス");
  });

  it.for([
    { name: "受付中", locked: false },
    { name: "締め切ったあと", locked: true },
  ])("曲名表示から締切まではデモを開けない: $name", ({ locked }) => {
    // Arrange
    const room = bettingRoom();
    if (locked) lock(room);

    // Act
    const out = room.go({ kind: "demoStart" });

    // Assert
    expect(types(out)).toEqual(["admin.rejected"]);
  });

  it("ロビーのデモ中もチームを足せ、足したチームにも練習用のコインを配る。版番号は変えない（決定18）", () => {
    // Arrange
    const { core, go } = lobbyRoom();
    go({ kind: "demoStart" });

    // Act
    go({ kind: "addTeam" });

    // Assert
    expect(core.view().teams.map((t) => t.id)).toEqual(["t1", "t2", "t3", "t4"]);
    expect(core.view()).toMatchObject({ version: 0, demo: { phase: "practicing", coins: { t4: DEMO_COINS } } });
  });

  /** ロビーでデモを開き、チーム4 を足して、アリスがそこへ移った。 */
  function movedToNewTeam() {
    const room = lobbyRoom();
    room.go({ kind: "demoStart" });
    room.go({ kind: "addTeam" });
    room.core.handle(room.alice, { type: "member.update", teamId: "t4" });
    return room;
  }

  it("足したチームに移って、デモの賭けができる", () => {
    // Arrange
    const { core, alice } = movedToNewTeam();

    // Act
    const out = core.handle(alice, place("d:1", "d1", 100));

    // Assert
    expect(types(out)).toEqual(["bet.applied"]);
    expect(core.view().demo?.coins.t4).toBe(DEMO_COINS - 100);
  });

  it("デモのやり直しで、足したチームにも配り直す", () => {
    // Arrange
    const { core, alice, go } = movedToNewTeam();
    core.handle(alice, place("d:1", "d1", 100));
    go({ kind: "demoReveal" });

    // Act
    go({ kind: "demoRetry" });

    // Assert
    expect(core.view().demo?.coins).toEqual({ t1: DEMO_COINS, t2: DEMO_COINS, t3: DEMO_COINS, t4: DEMO_COINS });
  });

  /** ロビーで司会者がデモを開いたあとに、遅れて1人が参加した。 */
  function lateJoiner() {
    const { core } = createRoom();
    const host = joinAsHost(core, "司会", "t1");
    core.handle(host, admin(core, { kind: "demoStart" }));
    return { core, host, late: joinAs(core, "遅刻", "t2") };
  }

  it("ロビーのデモ中に参加した人も、デモの賭けができる", () => {
    // Arrange
    const { core, late } = lateJoiner();

    // Act
    core.handle(late, place("l:1", "d5", 100));

    // Assert
    expect(core.view().demo?.coins.t2).toBe(900);
  });

  it("ロビーのデモ中もチームを変えられる", () => {
    // Arrange
    const { core, late } = lateJoiner();

    // Act
    core.handle(late, { type: "member.update", teamId: "t3" });

    // Assert
    expect(core.view().members.find((member) => member.id === late)?.teamId).toBe("t3");
  });

  it("デモを開いたまま開始すると、デモを閉じ、練習のコインと賭けは残らない", () => {
    // Arrange
    const { core, host, late } = lateJoiner();
    core.handle(late, place("l:1", "d5", 100));

    // Act
    core.handle(host, admin(core, { kind: "startGame" }));

    // Assert
    expect(core.view()).toMatchObject({ phase: "waiting", demo: null, bets: [] });
    expect(coinsOf(core.view())).toEqual({ t1: 1000, t2: 1000, t3: 1000 });
  });
});

describe("保存と復元", () => {
  type Seat = "alice" | "bob";
  /** ロビーから閉じるまでの操作の列。どの手前で保存して戻しても、戻したルームは元と同じに振る舞う。 */
  type Step = { name: string; by: Seat; message: (core: RoomCore) => ClientMessage } | { name: string; alarm: true };
  const hostStep = (action: AdminAction): Step => ({
    name: action.kind,
    by: "alice",
    message: (core) => admin(core, action),
  });
  const STEPS: Step[] = [
    hostStep({ kind: "demoStart" }),
    { name: "デモの賭け", by: "alice", message: () => place("d:1", "d1", 100) },
    hostStep({ kind: "demoEnd" }),
    hostStep({ kind: "startGame" }),
    hostStep({ kind: "changeArtist", artistId: "artist-a" }),
    hostStep({ kind: "showTitle", songId: "a1" }),
    hostStep({ kind: "betStart" }),
    { name: "賭け", by: "alice", message: () => place("a:1", "a-summer", 100) },
    // 置いたチップも戻るので、復元後の送り直しも二重にならない
    { name: "同じ賭けの送り直し", by: "alice", message: () => place("a:1", "a-summer", 100) },
    { name: "ほかの人のチップの取り消し", by: "bob", message: () => undoChip("b:1", "a:1") },
    { name: "2枚目の賭け", by: "alice", message: () => place("a:2", "a-tears", 50) },
    { name: "取り消し", by: "alice", message: () => undoChip("a:3", "a:2") },
    // 取り消しの記録も戻るので、復元後の取り消しの送り直しも外し直さない
    { name: "同じ取り消しの送り直し", by: "alice", message: () => undoChip("a:3", "a:2") },
    { name: "締切のアラーム", alarm: true },
    hostStep({ kind: "reveal" }),
    hostStep({ kind: "demoStart" }),
    hostStep({ kind: "demoReveal" }),
    hostStep({ kind: "demoEnd" }),
    hostStep({ kind: "undo" }),
    hostStep({ kind: "reveal" }),
    hostStep({ kind: "end" }),
    hostStep({ kind: "undo" }),
    hostStep({ kind: "end" }),
    hostStep({ kind: "playAgain" }),
    hostStep({ kind: "startGame" }),
    hostStep({ kind: "end" }),
    hostStep({ kind: "close" }),
  ];
  const CASES = STEPS.map((step, index) => ({ name: `${index + 1}. ${step.name}`, index }));

  /** 一つの操作を流す。アラームは、締切時刻 + 猶予まで時計を進めて鳴らす（元と戻したルームは同じ時計を使う）。 */
  function run(room: ReturnType<typeof lobbyRoom>, core: RoomCore, step: Step) {
    if (!("alarm" in step)) return core.handle(room[step.by], step.message(core));
    room.clock.now = core.alarmAt()!;
    return core.deadline();
  }

  /** `index` 番目の操作の手前まで進めたルームと、そこで保存したもの。 */
  function before(index: number) {
    const room = lobbyRoom();
    for (const step of STEPS.slice(0, index)) run(room, room.core, step);
    return { room, saved: stored(room.core), next: STEPS[index]! };
  }

  it.for(CASES)("保存して戻したルームは、表示もアラームも保存も元と同じ: $name の手前", ({ index }) => {
    // Arrange
    const { room, saved } = before(index);

    // Act
    const restored = restoreFrom(room, saved);

    // Assert
    expect(restored.view()).toEqual(room.core.view());
    expect(restored.save()).toEqual(saved);
    expect(restored.alarmAt()).toBe(room.core.alarmAt());
    expect(restored.authenticate(room.alice, "id2")).toBe(true);
  });

  it.for(CASES)("保存して戻したルームに次の操作を送ると、元と同じ結果になる: $name", ({ index }) => {
    // Arrange
    const { room, saved, next } = before(index);
    const restored = restoreFrom(room, saved);

    // Act
    const outs = { restored: run(room, restored, next), original: run(room, room.core, next) };

    // Assert
    expect(outs.restored).toEqual(outs.original);
    expect(restored.save()).toEqual(room.core.save());
  });

  /** アリスが1枚置いた受付中に保存した。 */
  function savedWhileBetting() {
    const room = bettingRoom();
    room.core.handle(room.alice, place("a:1", "a-summer", 100));
    return { ...room, saved: stored(room.core), alarmAt: room.core.alarmAt()! };
  }

  it("締切時刻 + 猶予より前に戻したら、受付中のまま", () => {
    // Arrange
    const room = savedWhileBetting();
    room.clock.now = room.alarmAt - 1;

    // Act
    const restored = restoreFrom(room, room.saved);

    // Assert
    expect(restored.view().phase).toBe("betting");
  });

  /** 締切時刻 + 猶予を過ぎてから戻したルーム。 */
  function restoredLate() {
    const room = savedWhileBetting();
    room.clock.now = room.alarmAt;
    return { ...room, restored: restoreFrom(room, room.saved) };
  }

  it("締切時刻 + 猶予を過ぎてから戻すと締め、アラームを外す", () => {
    // Act
    const { restored } = restoredLate();

    // Assert
    expect(restored.view()).toMatchObject({ phase: "locked", deadline: null, bets: [expect.anything()] });
    expect(restored.alarmAt()).toBeNull();
  });

  it("戻して締めた分は、次のアラームで全員に知らせる", () => {
    // Arrange
    const { restored } = restoredLate();

    // Act
    const out = restored.deadline();

    // Assert
    expect(types(out)).toEqual(["room.snapshot"]);
  });

  it("戻して締めた分を知らせたあとのアラームでは、何もしない", () => {
    // Arrange
    const { restored } = restoredLate();
    restored.deadline();

    // Act
    const out = restored.deadline();

    // Assert
    expect(out).toEqual([]);
  });

  it.for<{
    name: string;
    send: (room: ReturnType<typeof restoredLate>) => ReturnType<RoomCore["handle"]>;
    types: string[];
  }>([
    {
      name: "賭けは断り、締めた分を先に添える",
      send: ({ restored, bob }) => restored.handle(bob, place("b:1", "a-bike", 10)),
      types: ["room.snapshot", "bet.rejected"],
    },
    {
      name: "断った司会者の操作にも、締めた分を添える",
      send: ({ restored, alice }) => hostGo(restored, alice)({ kind: "betStart" }),
      types: ["room.snapshot", "admin.rejected"],
    },
    {
      name: "通った司会者の操作は、その結果の全員への局面1つと受け付けの知らせだけを返す",
      send: ({ restored, alice }) => hostGo(restored, alice)({ kind: "reveal" }),
      types: ["room.snapshot", "admin.accepted"],
    },
  ])("戻して締めた分は、次に返すメッセージで全員に知らせる: $name", ({ send, types: expected }) => {
    // Arrange
    const room = restoredLate();

    // Act
    const out = send(room);

    // Assert
    expect(types(out)).toEqual(expected);
  });

  it("新しい版のデータセットは、新しいルームが使う（例外30）", () => {
    // Arrange: 新しい版では曲A1 がなくなる
    const next = [{ ...artistA, songs: [{ id: "a9", title: "新曲", answers: ["a-sky"] }] }];

    // Act
    const { core } = createRoom(DEFAULT_SETTINGS, next);

    // Assert
    expect(core.data()).toMatchObject({ datasets: [{ songs: [{ id: "a9" }] }] });
  });

  it("動いているルームは作ったときのデータセットで戻すので、新しい版が入っても続けられる（例外30）", () => {
    // Arrange: DO にはルームと一緒に、作ったときのデータセットを置いている
    const room = bettingRoom();
    room.core.handle(room.alice, place("a:1", "a-bike", 100));
    const kept = JSON.parse(JSON.stringify({ saved: room.core.save(), datasets }));
    const { deps, clock } = roomDeps(kept.datasets);
    const restored = restoreFrom({ deps }, kept.saved);
    lock({ core: restored, clock });

    // Act
    hostGo(restored, room.alice)({ kind: "reveal" });

    // Assert
    expect(restored.view()).toMatchObject({ phase: "revealed", songId: "a1", answers: ["a-summer", "a-bike"] });
    expect(restored.view().teams[0]!.coins).toBe(1000 - 100 + 1400);
  });

  it.for<{ name: string; broken: (saved: SavedRoom) => unknown }>([
    {
      name: "ルームの機械の版が違う",
      broken: (saved) => ({
        ...saved,
        room: {
          ...saved.room,
          machine: { ...saved.room.machine, version: `${saved.room.machine?.version ?? ""}-old` },
        },
      }),
    },
    {
      name: "デモの機械の版が違う",
      broken: (saved) => ({
        ...saved,
        demo: {
          ...saved.demo!,
          machine: { ...saved.demo!.machine, version: `${saved.demo!.machine?.version ?? ""}-old` },
        },
      }),
    },
    // 版を入れる前の形（局面と context だけ）
    { name: "前の形", broken: (saved) => ({ ...saved, room: { value: "betting", context: {} }, demo: null }) },
  ])("戻せない保存は捨てる: $name", ({ broken }) => {
    // Arrange
    const room = startedRoom();
    room.go({ kind: "demoStart" });
    const input = JSON.parse(JSON.stringify(broken(stored(room.core)))) as SavedRoom;

    // Act
    const restored = restoreRoomCore(room.deps, input);

    // Assert
    expect(restored).toBeNull();
  });
});

describe("保存するか（dirty）", () => {
  it("作ったばかりのルームは、保存がいる", () => {
    // Act
    const { core } = createRoom();

    // Assert
    expect(core.dirty).toBe(true);
  });

  it("保存すると、保存はいらなくなる", () => {
    // Arrange
    const { core } = createRoom();

    // Act
    core.save();

    // Assert
    expect(core.dirty).toBe(false);
  });

  it.for<{
    name: string;
    arrange: (room: ReturnType<typeof lobbyRoom>) => void;
    act: (room: ReturnType<typeof lobbyRoom>) => unknown;
  }>([
    { name: "参加", arrange: asIs, act: ({ core }) => joinAs(core, "キャロル", "t3") },
    { name: "デモを開く", arrange: asIs, act: ({ go }) => go({ kind: "demoStart" }) },
    {
      name: "デモの賭け",
      arrange: ({ go }) => {
        go({ kind: "demoStart" });
      },
      act: ({ core, alice }) => core.handle(alice, place("d:1", "d1", 100)),
    },
    {
      name: "デモを閉じる",
      arrange: ({ go }) => {
        go({ kind: "demoStart" });
      },
      act: ({ go }) => go({ kind: "demoEnd" }),
    },
    {
      name: "名前の変更",
      arrange: asIs,
      act: ({ core, alice }) => core.handle(alice, { type: "member.update", nickname: "司会" }),
    },
  ])("受け付けた操作は保存がいる: $name", ({ arrange, act }) => {
    // Arrange
    const room = lobbyRoom();
    arrange(room);
    room.core.save();

    // Act
    act(room);

    // Assert
    expect(room.core.dirty).toBe(true);
  });

  it.for<{ name: string; act: (room: ReturnType<typeof bettingRoom>) => unknown }>([
    { name: "同じ操作番号の送り直し", act: ({ core, alice }) => core.handle(alice, place("a:1", "a-summer", 100)) },
    { name: "ほかの端末が同じ操作番号で置く", act: ({ core, bob }) => core.handle(bob, place("a:1", "a-summer", 100)) },
    { name: "ないワード", act: ({ core, bob }) => core.handle(bob, place("b:1", "nope", 10)) },
    { name: "ほかの人のチップの取り消し", act: ({ core, bob }) => core.handle(bob, undoChip("b:2", "a:1")) },
    {
      name: "古い版の司会者の操作",
      act: ({ core, alice }) =>
        core.handle(alice, { type: "admin", expectedVersion: core.view().version - 1, action: { kind: "abort" } }),
    },
    { name: "今はできない司会者の操作", act: ({ go }) => go({ kind: "reveal" }) },
  ])("却下したものは書かない: $name", ({ act }) => {
    // Arrange
    const room = bettingRoom();
    room.core.handle(room.alice, place("a:1", "a-summer", 100));
    room.core.save();

    // Act
    act(room);

    // Assert
    expect(room.core.dirty).toBe(false);
  });

  it("締め切ったあとの賭けは断るが、締めたこと自体は書く", () => {
    // Arrange
    const { core, clock, bob } = bettingRoom();
    core.save();
    clock.now = core.alarmAt()!;

    // Act
    core.handle(bob, place("b:3", "a-bike", 10));

    // Assert
    expect(core.dirty).toBe(true);
  });

  it("締めたあとに届いた賭けは書かない", () => {
    // Arrange
    const { core, clock, bob } = bettingRoom();
    clock.now = core.alarmAt()!;
    core.handle(bob, place("b:3", "a-bike", 10));
    core.save();

    // Act
    core.handle(bob, place("b:4", "a-bike", 10));

    // Assert
    expect(core.dirty).toBe(false);
  });

  it.for<{
    name: string;
    change: (room: ReturnType<typeof lobbyRoom>) => ClientMessage & { type: "member.update" };
    by: "alice" | "bob";
    replied: boolean;
  }>([
    {
      name: "同じチームを選び直す",
      change: () => ({ type: "member.update", teamId: "t1" }),
      by: "alice",
      replied: false,
    },
    // 番号付きの名前の人が元の名前を選び直しても、同じ番号になるだけ
    {
      name: "番号付きの人が元の名前を選び直す",
      change: () => ({ type: "member.update", nickname: "アリス" }),
      by: "bob",
      replied: false,
    },
    // 受け付けない変更（ないチーム）も書かず、送った人に今の状態を返して表示を戻させる
    { name: "ないチーム", change: () => ({ type: "member.update", teamId: "t9" }), by: "bob", replied: true },
  ])("名前もチームも変わらない変更は書かず、誰にも配らない: $name", ({ change, by, replied }) => {
    // Arrange: ボブはアリスのチームに入って「アリス2」になった
    const room = lobbyRoom();
    room.core.handle(room.bob, { type: "member.update", nickname: "アリス", teamId: "t1" });
    room.core.save();
    const reply = { to: { memberId: room[by] }, message: expect.objectContaining({ type: "room.snapshot" }) };

    // Act
    const out = room.core.handle(room[by], change(room));

    // Assert
    expect(out).toEqual(replied ? [reply] : []);
    expect(room.core.dirty).toBe(false);
    expect(nicknameOf(room.core, room.bob)).toBe("アリス2");
  });

  it.for([
    { name: "締切の前に戻した", late: false, dirty: false },
    { name: "締切を過ぎて戻して締めた", late: true, dirty: true },
  ])("保存から戻したルームが書く必要があるか: $name", ({ late, dirty }) => {
    // Arrange
    const room = bettingRoom();
    const saved = stored(room.core);
    if (late) room.clock.now = room.core.alarmAt()!;

    // Act
    const restored = restoreFrom(room, saved);

    // Assert
    expect(restored.dirty).toBe(dirty);
  });

  it.for<{ name: string; message: (core: RoomCore) => ClientMessage; reply: unknown }>([
    {
      name: "賭け",
      message: () => place("a:1", "d1", 10),
      reply: { type: "bet.rejected", opId: "a:1", reason: "invalid" },
    },
    {
      name: "取り消し",
      message: () => undoChip("a:2", "a:1"),
      reply: { type: "bet.rejected", opId: "a:2", reason: "invalid" },
    },
    {
      name: "司会者の操作",
      message: (core) => admin(core, { kind: "startGame" }),
      reply: { type: "admin.rejected", version: 0, reason: "invalid" },
    },
    // 名前やチームの変更には、表示を戻させるために今の局面を返す
    {
      name: "名前とチームの変更",
      message: () => ({ type: "member.update", teamId: "t2" }),
      reply: expect.objectContaining({ type: "room.snapshot" }),
    },
  ])("保存できなかった操作は、送った人にだけ今ある却下の知らせで断る: $name", ({ message, reply }) => {
    // Arrange
    const { core, alice } = lobbyRoom();

    // Act
    const out = core.refuse(alice, message(core));

    // Assert
    expect(out).toEqual([{ to: { memberId: alice }, message: reply }]);
  });
});

describe("司会者はルームに1人だけ", () => {
  const claim = (takeover = false): ClientMessage => ({ type: "host.claim", takeover });
  const release: ClientMessage = { type: "host.release" };

  it("誰もオンにしていなければ、オンにした人が司会者になり、全員に局面を配る", () => {
    // Arrange
    const { core } = createRoom();
    const taro = joinAs(core, "たろう", "t1");

    // Act
    const out = core.handle(taro, claim());

    // Assert
    expect(types(out)).toEqual(["room.snapshot"]);
    expect(out[0]!.to).toBe("all");
    expect(core.view().hostId).toBe(taro);
  });

  it("参加していない人がオンにしようとしても、司会者にならず何も配らない", () => {
    // Arrange
    const { core } = createRoom();
    joinAs(core, "たろう", "t1");

    // Act
    const out = core.handle("stranger", claim(true));

    // Assert
    expect(out).toEqual([]);
    expect(core.view().hostId).toBeNull();
  });

  it("もう自分がオンなら、何も配らない", () => {
    // Arrange
    const { core, alice } = lobbyRoom();

    // Act
    const out = core.handle(alice, claim());

    // Assert
    expect(out).toEqual([]);
    expect(core.view().hostId).toBe(alice);
  });

  it("ほかの人がオンなら代わらず、送った人にだけ、いまの司会者を知らせる", () => {
    // Arrange
    const { core, alice, bob } = lobbyRoom();

    // Act
    const out = core.handle(bob, claim());

    // Assert
    expect(out).toEqual([{ to: { memberId: bob }, message: { type: "host.busy", hostId: alice } }]);
    expect(core.view().hostId).toBe(alice);
  });

  it("代わると確かめて送り直せば、その人が司会者になり、前の司会者の操作は断る", () => {
    // Arrange
    const { core, alice, bob, go } = lobbyRoom();

    // Act
    const out = core.handle(bob, claim(true));

    // Assert
    expect(types(out)).toEqual(["room.snapshot"]);
    expect(core.view().hostId).toBe(bob);
    expect(go({ kind: "startGame" }, alice)).toEqual([
      { to: { memberId: alice }, message: { type: "admin.rejected", version: 0, reason: "notHost" } },
    ]);
  });

  it("司会者でない人の操作は、版番号が合っていても notHost で断り、局面を変えない", () => {
    // Arrange
    const { core, bob, go } = lobbyRoom();
    const before = core.view();

    // Act
    const out = go({ kind: "startGame" }, bob);

    // Assert
    expect(out).toEqual([
      { to: { memberId: bob }, message: { type: "admin.rejected", version: 0, reason: "notHost" } },
    ]);
    expect(core.view()).toEqual(before);
  });

  it("司会者でない人の古い版番号の操作も、stale より先に notHost で断る", () => {
    // Arrange
    const { core, bob } = startedRoom();

    // Act
    const out = core.handle(bob, { type: "admin", expectedVersion: 0, action: { kind: "betStart" } });

    // Assert
    expect(out[0]!.message).toMatchObject({ type: "admin.rejected", reason: "notHost" });
  });

  it("司会者がオフにすると誰も司会者でなくなり、ほかの人がオフを送っても変わらない", () => {
    // Arrange
    const { core, alice, bob } = lobbyRoom();
    const ignored = core.handle(bob, release);

    // Act
    const out = core.handle(alice, release);

    // Assert
    expect(ignored).toEqual([]);
    expect(types(out)).toEqual(["room.snapshot"]);
    expect(core.view().hostId).toBeNull();
  });

  it("メンバーでない人は司会者になれない", () => {
    // Arrange
    const { core } = createRoom();

    // Act
    const out = core.handle("nobody", claim(true));

    // Assert
    expect(out).toEqual([]);
    expect(core.view().hostId).toBeNull();
  });

  it("司会者は保存して戻しても司会者のまま", () => {
    // Arrange
    const room = lobbyRoom();

    // Act
    const restored = restoreFrom(room, stored(room.core));

    // Assert
    expect(restored.view().hostId).toBe(room.alice);
    expect(types(hostGo(restored, room.alice)({ kind: "startGame" }))).toEqual(["room.snapshot", "admin.accepted"]);
  });

  it("司会者のいない古い保存は、司会者なしで戻す", () => {
    // Arrange
    const room = lobbyRoom();
    const { host: _dropped, ...old } = stored(room.core);

    // Act
    const restored = restoreFrom(room, old);

    // Assert
    expect(restored.view().hostId).toBeNull();
  });

  it("司会者が変わると保存がいる", () => {
    // Arrange
    const { core, bob } = lobbyRoom();
    const saved = stored(core);

    // Act
    core.handle(bob, claim(true));

    // Assert
    expect(stored(core)).not.toEqual(saved);
    expect(stored(core).host).toBe(bob);
  });
});

describe("チームを減らす", () => {
  it("最後のチームに誰もいなければ減らし、版番号は変えない", () => {
    // Arrange
    const { core, go } = lobbyRoom();

    // Act
    const out = go({ kind: "removeTeam" });

    // Assert
    expect(types(out)).toEqual(["room.snapshot", "admin.accepted"]);
    expect(core.view().teams.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(core.view().version).toBe(0);
  });

  it("2チームより少なくはできない", () => {
    // Arrange
    const { core, go } = lobbyRoom();
    go({ kind: "removeTeam" });

    // Act
    const out = go({ kind: "removeTeam" });

    // Assert
    expect(types(out)).toEqual(["admin.rejected"]);
    expect(core.view().teams).toHaveLength(2);
  });

  it("最後のチームに人がいれば減らさない", () => {
    // Arrange
    const { core, go } = lobbyRoom();
    joinAs(core, "さくら", "t3");

    // Act
    const out = go({ kind: "removeTeam" });

    // Assert
    expect(out[0]!.message).toMatchObject({ type: "admin.rejected", reason: "invalid" });
    expect(core.view().teams).toHaveLength(3);
  });

  it("減らしたあとに足すと、同じ番号のチームがまた増える", () => {
    // Arrange
    const { core, go } = lobbyRoom();
    go({ kind: "removeTeam" });

    // Act
    go({ kind: "addTeam" });

    // Assert
    expect(core.view().teams.map((t) => [t.id, t.name])).toEqual([
      ["t1", "チーム1"],
      ["t2", "チーム2"],
      ["t3", "チーム3"],
    ]);
  });

  it.for([
    { name: "開始のあと", arrange: () => startedRoom() },
    {
      name: "デモの最中",
      arrange: () => {
        const room = lobbyRoom();
        room.go({ kind: "demoStart" });
        return room;
      },
    },
  ])("$name は減らせない", ({ arrange }) => {
    // Arrange
    const { core, go } = arrange();

    // Act
    const out = go({ kind: "removeTeam" });

    // Assert
    expect(types(out)).toEqual(["admin.rejected"]);
    expect(core.view().teams).toHaveLength(3);
  });
});

describe("どのチームにも入らない人（司会だけ）", () => {
  it("チームを選ばずに参加でき、司会者になって進められる", () => {
    // Arrange
    const { core } = createRoom();
    const mc = joinAsHost(core, "司会", null);
    joinAs(core, "たろう", "t1");

    // Act
    const out = hostGo(core, mc)({ kind: "startGame" });

    // Assert
    expect(types(out)).toEqual(["room.snapshot", "admin.accepted"]);
    expect(core.view().members.find((member) => member.id === mc)?.teamId).toBeNull();
  });

  it("チームに入っている人がいなければ、開始できない", () => {
    // Arrange
    const { core } = createRoom();
    const mc = joinAsHost(core, "司会", null);

    // Act
    const out = hostGo(core, mc)({ kind: "startGame" });

    // Assert
    expect(out[0]!.message).toMatchObject({ type: "admin.rejected", reason: "invalid" });
    expect(core.view().phase).toBe("lobby");
  });

  it("チームなしの人は賭けられない", () => {
    // Arrange
    const room = lobbyRoom();
    const mc = joinAs(room.core, "司会", null);
    room.go({ kind: "startGame" });
    room.go({ kind: "changeArtist", artistId: "artist-a" });
    room.go({ kind: "showTitle", songId: "a1" });
    room.go({ kind: "betStart" });

    // Act
    const out = room.core.handle(mc, place("m:1", "a-summer", 10));

    // Assert
    expect(out).toEqual([{ to: { memberId: mc }, message: { type: "bet.rejected", opId: "m:1", reason: "invalid" } }]);
    expect(room.core.view().bets).toEqual([]);
  });

  it("チームを抜けても、抜ける前に置いたチップは外せ、送り直した操作には同じ結果を返す", () => {
    // Arrange
    const { core, bob, go } = lobbyRoom();
    go({ kind: "demoStart" });
    core.handle(bob, place("d:1", "d1", 100));
    core.handle(bob, { type: "member.update", teamId: null });

    // Act
    const resent = core.handle(bob, place("d:1", "d1", 100));
    core.handle(bob, undoChip("d:2", "d:1"));

    // Assert
    expect(resent).toMatchObject([{ to: { memberId: bob }, message: { type: "bet.applied", demo: true } }]);
    expect(core.view().demo).toMatchObject({ bets: [] });
  });

  it("ロビーでチームを抜けられ、また入れる", () => {
    // Arrange
    const { core, bob } = lobbyRoom();
    core.handle(bob, { type: "member.update", teamId: null });
    const left = core.view().members.find((member) => member.id === bob)?.teamId;

    // Act
    core.handle(bob, { type: "member.update", teamId: "t3" });

    // Assert
    expect(left).toBeNull();
    expect(core.view().members.find((member) => member.id === bob)?.teamId).toBe("t3");
  });

  it("チームなしの人どうしで同じ名前なら、番号を付ける", () => {
    // Arrange
    const { core } = createRoom();
    joinAs(core, "司会", null);

    // Act
    const id = joinAs(core, "司会", null);

    // Assert
    expect(nicknameOf(core, id)).toBe("司会2");
  });
});
