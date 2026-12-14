/**
 * ルームのサービス（room/service/room-service.ts）。Durable Object の入口（起きる、つなぐ、メッセージ、アラーム、作る、参加）を、
 * 本物の RoomCore とユースケースで動かし、外のもの（保存先、アラーム、接続、ログ、時計、ID）だけを偽物（test/fakes.ts）にして、
 * 書いたもの、送ったもの、入れたアラーム、書いたログを確かめる。workerd の中の本物は test/worker/party.test.ts。
 */
import { describe, expect, it } from "vite-plus/test";
import { createRoomService } from "../src/server/room/service/room-service";
import type { RoomService } from "../src/server/room/service/room-service";
import type { Stored } from "../src/server/room/service/stored";
import type { AdminAction, ClientMessage, Pass, RoomView, ServerMessage } from "../src/shared/protocol";
import { CLOSE_REFUSED } from "../src/shared/protocol";
import { applyBet, patched } from "../src/client/view-update";
import { CHIPS, DEFAULT_SETTINGS, GLOW_LEAD_MS, GRACE_MS } from "../src/shared/rules";
import type { Dataset } from "../src/shared/dataset";
import { artistA, datasets } from "./datasets";
import { FakeAlarm, FakeLog, FakeOutbox, FakePeer, FakeRoomStore, roomDeps } from "./fakes";
import { covers } from "./requirements";
import savedRooms from "./saved-rooms.json";

/** いま Worker に入っているデータセットの版。 */
const VERSION = "data-1";
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
/** ルームを作成時刻（偽物の時計の始まり）。 */
const CREATED = 1_000_000;

type Setup = ReturnType<typeof setup>;

/** 偽物の外のものを渡したサービス。`stored` は保存先に置いてあるもの。 */
function setup(stored: { room?: unknown; data?: unknown } = {}, current: readonly Dataset[] = datasets) {
  const store = new FakeRoomStore(stored);
  const alarm = new FakeAlarm();
  const outbox = new FakeOutbox();
  const logs = new FakeLog();
  const { deps, clock } = roomDeps(current);
  const open = (): RoomService =>
    createRoomService({
      code: "1234",
      store,
      alarm,
      outbox,
      current: { version: VERSION, datasets: current },
      now: deps.now,
      newId: deps.newId,
      log: logs.log,
    });
  return { service: open(), open, store, alarm, outbox, logs, clock };
}

/** 置いてあるルーム（`saved-rooms.json` の1つ）といまの版のデータを置いて起きたサービス。 */
function woke(name: string, change: (stored: Stored) => unknown = (stored) => stored) {
  const entry = savedRooms.find((each) => each.name === name)!;
  const room = setup({ room: change(structuredClone(entry.stored) as Stored), data: { version: VERSION, datasets } });
  void room.service.start();
  return room;
}

/** 保存したルームにいたアリス（id1）とボブ（id3）の参加証。 */
const savedPass = { alice: { memberId: "id1", token: "id2" }, bob: { memberId: "id3", token: "id4" } };

/** 起きて、ルームを作ったところ。 */
function created() {
  const room = setup();
  void room.service.start();
  room.service.create(DEFAULT_SETTINGS, "req-create");
  return room;
}

/** 参加して、端末をつなぐ。 */
function seat(room: Setup, nickname: string, teamId: string): { peer: FakePeer; pass: Pass } {
  const result = room.service.join({ nickname, teamId }, "req-join");
  if ("error" in result) throw new Error(result.error);
  const peer = room.outbox.attach();
  room.service.connect(peer, result.pass, "req-connect");
  return { peer, pass: result.pass };
}

/** アリス（司会者）とボブが入ったロビー。 */
function lobby() {
  const room = created();
  const alice = seat(room, "アリス", "t1");
  const bob = seat(room, "ボブ", "t2");
  room.service.message(alice.peer, JSON.stringify({ type: "host.claim", takeover: false }));
  return { ...room, alice, bob };
}

const received = (peer: FakePeer) => peer.received as ServerMessage[];
/** 端末が持っている局面 */
const viewOf = (peer: FakePeer): RoomView => {
  let view: RoomView | null = null;
  for (const message of received(peer)) {
    if (message.type === "room.snapshot") ({ view } = message);
    else if (message.type === "room.patch") view = patched(view!, message);
    else if (message.type === "bet.applied" && view) view = applyBet(view, message);
  }
  return view!;
};
/** 届いた差分が、どれもその前に持っていた局面の番号からのものか */
const chained = (peer: FakePeer) => {
  let rev: number | undefined;
  return received(peer).every((message) => {
    if (message.type === "room.snapshot") ({ rev } = message);
    if (message.type !== "room.patch") return true;
    const follows = message.base === rev;
    ({ rev } = message);
    return follows;
  });
};
const say = (room: Setup, peer: FakePeer, message: ClientMessage) =>
  room.service.message(peer, JSON.stringify(message));
const go = (room: Setup, peer: FakePeer, action: AdminAction) =>
  say(room, peer, { type: "admin", expectedVersion: viewOf(peer).version, action });
const place = (opId: string): ClientMessage => ({ type: "bet.place", opId, wordId: "a-summer", amount: CHIPS[0] });

/** アリスとボブが入り、歌手A の曲A1 で受付を始めたところ。 */
function betting() {
  const room = lobby();
  go(room, room.alice.peer, { kind: "startGame" });
  go(room, room.alice.peer, { kind: "changeArtist", artistId: "artist-a" });
  go(room, room.alice.peer, { kind: "showTitle", songId: "a1" });
  go(room, room.alice.peer, { kind: "betStart" });
  return { ...room, deadline: viewOf(room.alice.peer).deadline! };
}

/** 保存先に置いてあるもので、別のサービスが起きる（休止から起きた Durable Object）。 */
function reopen(room: Setup) {
  const service = room.open();
  void service.start();
  return service;
}

/** 非同期のアラームの入れ直しが済むのを待つ。 */
const settle = async () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

describe("起きる（start）", () => {
  it("何も置いていなければ、ルームはない", () => {
    // Arrange
    const { service, logs } = setup();

    // Act
    void service.start();

    // Assert
    expect(service.peek()).toBeNull();
    expect(logs.lines).toEqual([]);
  });

  it("データだけで局面を置いていなければ、ルームはなく、残りは消す", async () => {
    // Arrange
    const { service, store, logs } = setup({ data: { version: VERSION, datasets } });

    // Act
    await service.start();

    // Assert
    expect(service.peek()).toBeNull();
    expect(store.read()).toEqual({ room: undefined, data: undefined });
    expect(logs.messages).toEqual(["room discarded"]);
  });

  it("データを一緒に置いていないルームは続けず、保存は消す", async () => {
    // Arrange
    const entry = savedRooms.find((each) => each.name === "ロビー")!;
    const { service, store, logs } = setup({ room: entry.stored });

    // Act
    await service.start();

    // Assert
    expect(service.peek()).toBeNull();
    expect(store.read()).toEqual({ room: undefined, data: undefined });
    expect(logs.messages).toEqual(["room discarded"]);
  });

  it("戻さなかった保存は消す", async () => {
    // Arrange
    const entry = savedRooms.find((each) => each.name === "受付中")!;
    const { service, store } = setup({
      room: { ...entry.stored, touchedAt: "now" },
      data: { version: VERSION, datasets },
    });

    // Act
    await service.start();

    // Assert
    expect(store.cleared).toBe(1);
    expect(store.read()).toEqual({ room: undefined, data: undefined });
  });

  it("戻さなかった保存を消し終わるまで、起きる処理を終えない（ほかの入口を待たせる）", async () => {
    // Arrange: 消すのに時間のかかる保存先
    const entry = savedRooms.find((each) => each.name === "受付中")!;
    const { service, store } = setup({
      room: { ...entry.stored, touchedAt: "now" },
      data: { version: VERSION, datasets },
    });
    const cleared = Promise.withResolvers<null>();
    const { clear } = store;
    store.clear = async () => {
      await cleared.promise;
      await clear();
    };
    const started: string[] = [];

    // Act
    const start = service.start().then(() => started.push("started"));
    await settle();
    const whileClearing = [...started];
    cleared.resolve(null);
    await start;

    // Assert
    expect(whileClearing).toEqual([]);
    expect(started).toEqual(["started"]);
    expect(store.cleared).toBe(1);
  });

  it("戻さなかった保存を消せなければ、書いて続ける（同じ番号で作り直せる）", async () => {
    // Arrange
    const entry = savedRooms.find((each) => each.name === "受付中")!;
    const { service, store, logs } = setup({
      room: { ...entry.stored, touchedAt: "now" },
      data: { version: VERSION, datasets },
    });
    store.fail = true;

    // Act
    await service.start();
    store.fail = false;
    const made = service.create(DEFAULT_SETTINGS, "req-create");

    // Assert
    expect(logs.lines).toMatchObject([
      { level: "info", message: "room discarded" },
      { origin: { trigger: "wake" }, level: "error", message: "room cleanup failed" },
    ]);
    expect(made).toBe(true);
  });

  it("戻せた保存と、何も置いていない保存先は消さない", async () => {
    // Arrange
    const empty = setup();
    const kept = woke("受付中");

    // Act
    await empty.service.start();
    await kept.service.start();

    // Assert
    expect([empty.store.cleared, kept.store.cleared]).toEqual([0, 0]);
    expect(kept.service.peek()).not.toBeNull();
  });

  it.for(savedRooms)("$name: 前のコードが保存したルームを戻す", (entry) => {
    // Act
    const { service, logs } = woke(entry.name);

    // Assert
    expect(service.peek()?.phase).toBe(entry.stored.saved.room.value);
    expect(logs.lines).toEqual([]);
  });

  it("前のコードが保存したルームに、参加証でつなげる", () => {
    // Arrange
    const room = woke("ロビーのデモ");
    const peer = room.outbox.attach();

    // Act
    room.service.connect(peer, savedPass.alice, "req-connect");

    // Assert
    expect(received(peer).map((message) => message.type)).toEqual(["room.data", "room.snapshot"]);
    expect(viewOf(peer).demo?.phase).toBe("practicing");
  });

  it("ログに書いた局面のない保存（置くようにする前のもの）も戻す", () => {
    // Act
    const { service } = woke("受付中", (stored) => ({ ...stored, mark: undefined }));

    // Assert
    expect(service.peek()?.phase).toBe("betting");
  });

  it.for<{ name: string; entry: string; corrupt: (stored: Stored) => unknown }>([
    { name: "保存がない", entry: "受付中", corrupt: (stored) => ({ ...stored, saved: undefined }) },
    { name: "最後の操作の時刻が数でない", entry: "受付中", corrupt: (stored) => ({ ...stored, touchedAt: "now" }) },
    {
      name: "ログに書いた局面が局面でない",
      entry: "受付中",
      corrupt: (stored) => ({ ...stored, mark: { phase: "nowhere", demo: false } }),
    },
    {
      name: "ログに書いたデモの有無が真偽でない",
      entry: "受付中",
      corrupt: (stored) => ({ ...stored, mark: { phase: "betting", demo: "no" } }),
    },
    {
      name: "版番号が数でない",
      entry: "受付中",
      corrupt: (stored) => ({ ...stored, saved: { ...stored.saved, version: "4" } }),
    },
    {
      name: "合言葉が文字でない",
      entry: "受付中",
      corrupt: (stored) => ({ ...stored, saved: { ...stored.saved, tokens: { id1: 2 } } }),
    },
    {
      name: "局面が動いていない",
      entry: "受付中",
      corrupt: (stored) => ({ ...stored, saved: { ...stored.saved, room: { ...stored.saved.room, status: "done" } } }),
    },
    {
      name: "局面がない",
      entry: "受付中",
      corrupt: (stored) => ({
        ...stored,
        saved: { ...stored.saved, room: { ...stored.saved.room, value: "nowhere" } },
      }),
    },
    {
      name: "別の機械の保存",
      entry: "受付中",
      corrupt: (stored) => ({
        ...stored,
        saved: { ...stored.saved, room: { ...stored.saved.room, machine: { id: "demo", version: "2" } } },
      }),
    },
    {
      name: "機械の版が文字でない",
      entry: "受付中",
      corrupt: (stored) => ({
        ...stored,
        saved: { ...stored.saved, room: { ...stored.saved.room, machine: { id: "room", version: 2 } } },
      }),
    },
    {
      name: "context の残高が負",
      entry: "受付中",
      corrupt: (stored) => {
        const room = stored.saved.room as Stored["saved"]["room"] & { context: object };
        return {
          ...stored,
          saved: { ...stored.saved, room: { ...room, context: { ...room.context, coins: { t1: -10 } } } },
        };
      },
    },
    {
      name: "デモの局面がない",
      entry: "ロビーのデモ",
      corrupt: (stored) => ({
        ...stored,
        saved: { ...stored.saved, demo: { ...stored.saved.demo!, value: "nowhere" } },
      }),
    },
    {
      name: "デモが別の機械の保存",
      entry: "ロビーのデモ",
      corrupt: (stored) => ({
        ...stored,
        saved: { ...stored.saved, demo: { ...stored.saved.demo!, machine: { id: "room", version: "2" } } },
      }),
    },
    {
      name: "デモの台帳の残高が負",
      entry: "ロビーのデモ",
      corrupt: (stored) => ({
        ...stored,
        saved: {
          ...stored.saved,
          demo: { ...stored.saved.demo!, context: { coins: { t1: -1 }, bets: [], undone: [] } },
        },
      }),
    },
  ])("形の合わない保存は捨てる: $name", ({ entry, corrupt }) => {
    // Act
    const { service, logs } = woke(entry, corrupt);

    // Assert
    expect(service.peek()).toBeNull();
    expect(logs.lines).toEqual([{ origin: { trigger: "wake" }, level: "info", message: "room discarded" }]);
  });

  it("機械の版が違う保存は捨てる", () => {
    // Act
    const { service, logs } = woke("受付中", (stored) => ({
      ...stored,
      saved: { ...stored.saved, room: { ...stored.saved.room, machine: { id: "room", version: "1" } } },
    }));

    // Assert
    expect(service.peek()).toBeNull();
    expect(logs.messages).toEqual(["room discarded"]);
  });

  it("サーバー関数で起きたときは、そのリクエスト ID をログに付ける", () => {
    // Arrange
    const entry = savedRooms.find((each) => each.name === "受付中")!;
    const { service, logs } = setup({
      room: { ...entry.stored, touchedAt: "now" },
      data: { version: VERSION, datasets },
    });

    // Act
    void service.start("req-wake");

    // Assert
    expect(logs.lines.map((line) => line.origin)).toEqual([{ requestId: "req-wake" }]);
  });

  it("いまの版のデータで作ったルームは、読み込み済みのデータセットを使う", () => {
    // Arrange: 置いてあるデータは同じ版なので、中身を読まない
    const entry = savedRooms.find((each) => each.name === "ロビー")!;
    const room = setup({ room: entry.stored, data: { version: VERSION, datasets: [] } });
    void room.service.start();
    const peer = room.outbox.attach();

    // Act
    room.service.connect(peer, savedPass.alice, "req-connect");

    // Assert
    const data = received(peer)[0] as Extract<ServerMessage, { type: "room.data" }>;

    expect(data.datasets.map((dataset) => dataset.artist.id)).toEqual(datasets.map((dataset) => dataset.artist.id));
  });

  it("前の版のデータで作ったルームは、置いてあるデータセットを検査し直して使う", () => {
    // Arrange: いまの版には歌手B もあるが、このルームを作ったときは歌手A だけだった
    const entry = savedRooms.find((each) => each.name === "受付中")!;
    const room = setup({ room: entry.stored, data: { version: "data-0", datasets: [artistA] } });
    void room.service.start();
    const peer = room.outbox.attach();

    // Act
    room.service.connect(peer, savedPass.alice, "req-connect");

    // Assert
    const data = received(peer)[0] as Extract<ServerMessage, { type: "room.data" }>;

    expect(data.datasets.map((dataset) => dataset.artist.id)).toEqual(["artist-a"]);
    expect(viewOf(peer).phase).toBe("betting");
  });

  it.for<{ name: string; data: unknown }>([
    { name: "版がない", data: { datasets } },
    { name: "データセットが並びでない", data: { version: "data-0", datasets: artistA } },
    {
      name: "前の版のデータセットが検査を通らない",
      data: { version: "data-0", datasets: [{ ...artistA, words: [] }] },
    },
  ])("形の合わないデータのルームは捨てる: $name", ({ data }) => {
    // Arrange
    const entry = savedRooms.find((each) => each.name === "受付中")!;
    const { service, logs } = setup({ room: entry.stored, data });

    // Act
    void service.start();

    // Assert
    expect(service.peek()).toBeNull();
    expect(logs.messages).toEqual(["room discarded"]);
  });

  it("保存先を読めなければ、書いてから投げる", async () => {
    // Arrange
    const { service, store, logs } = setup();
    store.unreadable = true;

    // Act
    const start = service.start();

    // Assert
    await expect(start).rejects.toThrow("storage unavailable");
    expect(logs.lines).toMatchObject([{ origin: { trigger: "wake" }, level: "error", message: "room start failed" }]);
  });

  it("休止中に締切を過ぎていたら、次の操作で局面の移り変わりを書く", () => {
    // Arrange: 受付中の保存（締切 1,020,000）。起きたのは締切 + 猶予のあと
    const entry = savedRooms.find((each) => each.name === "受付中")!;
    const room = setup({ room: entry.stored, data: { version: VERSION, datasets } });
    room.clock.now = 1_020_000 + GRACE_MS;
    void room.service.start();
    const peer = room.outbox.attach();
    room.service.connect(peer, savedPass.alice, "req-connect");

    // Act: 断られる賭け（締めたあと）
    say(room, peer, place("late"));

    // Assert
    expect(viewOf(peer).phase).toBe("locked");
    expect(room.logs.lines).toContainEqual({
      origin: { trigger: "message" },
      level: "info",
      message: "betting locked",
      fields: { phase: "locked", round: 1, from: "betting", bets: 2 },
    });
    expect((room.store.room as Stored).mark).toEqual({ phase: "locked", demo: false, host: null });
  });

  it("ログに書いた局面のない保存は、戻した局面を書いたものとする", () => {
    // Arrange
    const entry = savedRooms.find((each) => each.name === "受付中")!;
    const room = setup({ room: { ...entry.stored, mark: undefined }, data: { version: VERSION, datasets } });
    room.clock.now = 1_020_000 + GRACE_MS;
    void room.service.start();
    const peer = room.outbox.attach();
    room.service.connect(peer, savedPass.alice, "req-connect");

    // Act
    say(room, peer, place("late"));

    // Assert
    expect(room.logs.messages).not.toContain("betting locked");
  });
});

describe("置いたものから戻す", () => {
  it("どの局面も、置いたものから別のサービスが戻せる", () => {
    // Arrange
    const room = lobby();
    const { alice } = room;
    const phases: string[] = [];
    const demos: (string | undefined)[] = [];
    const observe = () => {
      const again = reopen(room);
      phases.push(again.peek()!.phase);
      const peer = new FakePeer();
      again.connect(peer, alice.pass, "req-connect");
      demos.push(viewOf(peer).demo?.phase);
    };

    // Act
    observe();
    go(room, alice.peer, { kind: "demoStart" });
    observe();
    go(room, alice.peer, { kind: "demoReveal" });
    observe();
    go(room, alice.peer, { kind: "demoEnd" });
    go(room, alice.peer, { kind: "startGame" });
    observe();
    go(room, alice.peer, { kind: "changeArtist", artistId: "artist-a" });
    go(room, alice.peer, { kind: "showTitle", songId: "a1" });
    observe();
    go(room, alice.peer, { kind: "betStart" });
    observe();
    room.clock.now = viewOf(alice.peer).deadline! + GRACE_MS;
    void room.service.alarm();
    observe();
    go(room, alice.peer, { kind: "reveal" });
    observe();
    go(room, alice.peer, { kind: "end" });
    observe();
    go(room, alice.peer, { kind: "close" });
    observe();

    // Assert
    expect(phases).toEqual([
      "lobby",
      "lobby",
      "lobby",
      "waiting",
      "titleShown",
      "betting",
      "locked",
      "revealed",
      "finished",
      "closed",
    ]);
    expect(demos).toEqual([
      undefined,
      "practicing",
      "practiceRevealed",
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe("つなぐ（connect）", () => {
  it("ルームがなければ断る", () => {
    // Arrange
    const room = setup();
    void room.service.start();
    const peer = room.outbox.attach();

    // Act
    room.service.connect(peer, savedPass.alice, "req-connect");

    // Assert
    expect(peer.closed).toEqual({ code: CLOSE_REFUSED, reason: "refused" });
    expect(peer.sent).toEqual([]);
    expect(room.logs.lines).toEqual([
      {
        origin: { requestId: "req-connect" },
        level: "warn",
        message: "room connection refused",
        fields: { reason: "noRoom" },
      },
    ]);
  });

  it("合言葉が違えば断る", () => {
    // Arrange
    const room = lobby();
    const peer = room.outbox.attach();

    // Act
    room.service.connect(peer, { memberId: room.alice.pass.memberId, token: "wrong" }, "req-connect");

    // Assert
    expect(peer.closed).toEqual({ code: CLOSE_REFUSED, reason: "refused" });
    expect(peer.who).toBeNull();
    expect(room.logs.lines.at(-1)).toEqual({
      origin: { requestId: "req-connect" },
      level: "warn",
      message: "room connection refused",
      fields: { reason: "pass" },
    });
  });

  it("参加証が合えば、接続に参加証と満タンの枠を持たせ、データ、局面の順に送る", () => {
    // Arrange
    const room = created();
    const result = room.service.join({ nickname: "アリス", teamId: "t1" }, "req-join");
    const { pass } = result as { pass: Pass };
    const peer = room.outbox.attach();
    room.clock.now += 5000;

    // Act
    room.service.connect(peer, { memberId: pass.memberId, token: pass.token }, "req-connect");

    // Assert
    expect(peer.closed).toBeNull();
    expect(peer.who).toEqual({ memberId: pass.memberId, token: pass.token, allowance: 40, at: room.clock.now });
    expect(received(peer)).toMatchObject([
      { type: "room.data", datasets: [{ artist: { id: "artist-a" } }, { artist: { id: "artist-b" } }] },
      { type: "room.snapshot", serverNow: room.clock.now, view: { phase: "lobby" } },
    ]);
  });

  it("休止中に締切を過ぎてから起きると、つないだ端末はいまの局面を受け取り、次は全員に局面を全部送る", async () => {
    // Arrange: 受付中のまま休止し、締切 + 猶予のあとに起きる（締めはまだ書いていない）
    const room = betting();
    room.clock.now = room.deadline + GRACE_MS;
    const peer = room.outbox.attach();

    // Act: つないだあと、締めを書く前にもう一度休止して起き、鳴ったアラームで締める
    reopen(room).connect(peer, room.bob.pass, "req-connect");
    const connected = received(peer).at(-1);
    await reopen(room).alarm();

    // Assert
    expect(connected).toMatchObject({ type: "room.snapshot", view: { phase: "locked" } });
    expect(received(peer).at(-1)).toMatchObject({ type: "room.snapshot", view: { phase: "locked" } });
    expect(received(room.alice.peer).at(-1)).toMatchObject({ type: "room.snapshot", view: { phase: "locked" } });
    expect(viewOf(peer)).toEqual(viewOf(room.alice.peer));
  });

  it("2台目にも同じデータを送る", () => {
    // Arrange
    const room = lobby();
    const peer = room.outbox.attach();

    // Act
    room.service.connect(peer, room.alice.pass, "req-connect");

    // Assert
    expect(peer.sent[0]).toBe(room.alice.peer.sent[0]);
  });
});

describe("メッセージ（message）", () => {
  it("参加証を確かめていない接続のメッセージは捨てる", () => {
    // Arrange
    const room = lobby();
    const stranger = room.outbox.attach();

    // Act
    say(room, stranger, place("op1"));

    // Assert
    expect(stranger.sent).toEqual([]);
    expect(room.logs.lines.at(-1)).toEqual({
      origin: { trigger: "message" },
      level: "debug",
      message: "room message rejected",
      fields: { reason: "unauthenticated" },
    });
  });

  it("作り直す前のルームの参加証で届いたメッセージは捨てる", () => {
    // Arrange: 部屋を閉じて、同じ番号で作り直した
    const room = lobby();
    const before = room.alice.peer.sent.length;
    go(room, room.alice.peer, { kind: "startGame" });
    go(room, room.alice.peer, { kind: "end" });
    go(room, room.alice.peer, { kind: "close" });
    room.service.create(DEFAULT_SETTINGS, "req-create");
    const old = new FakePeer();
    old.remember(room.alice.peer.who!);
    const sentBefore = room.alice.peer.sent.length;

    // Act
    say(room, old, place("op1"));

    // Assert
    expect(sentBefore).toBeGreaterThan(before);
    expect(old.sent).toEqual([]);
    expect(room.logs.lines.at(-1)?.fields).toEqual({ reason: "unauthenticated" });
  });

  it.for<{ name: string; raw: unknown }>([
    { name: "JSON でない", raw: "bet" },
    { name: "文字でない", raw: new ArrayBuffer(4) },
    { name: "メッセージの形でない", raw: JSON.stringify({ type: "bet.place" }) },
  ])("形の合わないメッセージは捨て、枠は使う: $name", ({ raw }) => {
    // Arrange: まだ何も送っていないボブの端末
    const room = lobby();
    const { peer } = room.bob;
    room.clock.now += 1;

    // Act
    room.service.message(peer, raw);

    // Assert
    expect(peer.who?.allowance).toBeCloseTo(40 - 1);
    expect(peer.who?.at).toBe(room.clock.now);
    expect(room.logs.lines.at(-1)).toEqual({
      origin: { trigger: "message" },
      level: "debug",
      message: "room message rejected",
      fields: { reason: "malformed" },
    });
  });

  it("枠の最後の1通は受ける", () => {
    // Arrange
    const room = lobby();
    const { peer } = room.alice;
    peer.remember({ ...peer.who!, allowance: 1, at: room.clock.now });

    // Act
    say(room, peer, place("op1"));

    // Assert
    expect(peer.closed).toBeNull();
    expect(received(peer).at(-1)).toEqual({ type: "bet.rejected", opId: "op1", reason: "closed" });
    expect(peer.who?.allowance).toBe(0);
  });

  it("枠を使い切った接続は切り、切ったあとに届いた分では何もしない", () => {
    // Arrange
    const room = lobby();
    const { peer } = room.alice;
    peer.remember({ ...peer.who!, allowance: 0, at: room.clock.now });
    const sent = peer.sent.length;

    // Act
    say(room, peer, place("op1"));
    say(room, peer, place("op2"));

    // Assert
    expect(peer.closed).toEqual({ code: 1008, reason: "too many messages" });
    expect(peer.sent).toHaveLength(sent);
    expect(room.logs.lines.filter((line) => line.message === "room flood")).toEqual([
      { origin: { trigger: "message" }, level: "warn", message: "room flood" },
    ]);
  });

  it("受け付けた賭けは、保存してから全員に配る", () => {
    // Arrange
    const room = betting();
    const { writes } = room.store;
    room.clock.now += 1000;

    // Act
    say(room, room.alice.peer, place("op1"));

    // Assert
    expect(room.store.writes).toBe(writes + 1);
    expect((room.store.room as Stored).touchedAt).toBe(room.clock.now);
    expect(received(room.bob.peer).at(-1)).toMatchObject({ type: "bet.applied", op: { kind: "place" } });
    expect(received(room.alice.peer).at(-1)).toMatchObject({ type: "bet.applied", op: { kind: "place" } });
  });

  it("断った操作は書かず、送った人にだけ返し、理由をログに書く", () => {
    // Arrange
    const room = lobby();
    const { writes } = room.store;
    const bobSent = room.bob.peer.sent.length;

    // Act
    say(room, room.alice.peer, place("op1"));

    // Assert
    expect(room.store.writes).toBe(writes);
    expect(room.bob.peer.sent).toHaveLength(bobSent);
    expect(received(room.alice.peer).at(-1)).toEqual({ type: "bet.rejected", opId: "op1", reason: "closed" });
    expect(room.logs.lines.at(-1)).toEqual({
      origin: { trigger: "message" },
      level: "debug",
      message: "room message rejected",
      fields: { type: "bet.place", reason: "closed" },
    });
  });

  it("局面が移ったら、保存したあとに移り変わりを書き、局面と一緒に置く", () => {
    // Arrange
    const room = lobby();

    // Act
    go(room, room.alice.peer, { kind: "startGame" });

    // Assert
    expect(room.logs.lines.at(-1)).toEqual({
      origin: { trigger: "message" },
      level: "info",
      message: "game started",
      fields: {
        phase: "waiting",
        round: 0,
        from: "lobby",
        teams: 3,
        members: 2,
        songs: DEFAULT_SETTINGS.songCount,
        betSeconds: DEFAULT_SETTINGS.betSeconds,
        initialCoins: DEFAULT_SETTINGS.initialCoins,
      },
    });
    expect((room.store.room as Stored).mark).toEqual({ phase: "waiting", demo: false, host: room.alice.pass.memberId });
  });

  it("司会者が代わったら、代わったことだけを書き（ID は書かない）、代わった人を局面と一緒に置く", () => {
    // Arrange
    const room = lobby();

    // Act
    say(room, room.bob.peer, { type: "host.claim", takeover: true });

    // Assert
    expect(room.logs.lines.at(-1)).toEqual({
      origin: { trigger: "message" },
      level: "info",
      message: "host taken over",
      fields: { phase: "lobby", round: 0 },
    });
    expect((room.store.room as Stored).mark).toEqual({ phase: "lobby", demo: false, host: room.bob.pass.memberId });
  });

  it("移り変わりは前に書いた局面から書く", () => {
    // Arrange
    const room = lobby();
    go(room, room.alice.peer, { kind: "startGame" });

    // Act
    go(room, room.alice.peer, { kind: "end" });

    // Assert
    expect(room.logs.lines.at(-1)).toMatchObject({ message: "game finished", fields: { from: "waiting" } });
  });

  it("保存できなかった操作は、保存してある状態に戻し、送った人にだけ断る", () => {
    // Arrange
    const room = betting();
    room.store.fail = true;
    const bobSent = room.bob.peer.sent.length;

    // Act
    say(room, room.alice.peer, place("op1"));

    // Assert
    expect(room.bob.peer.sent).toHaveLength(bobSent);
    expect(received(room.alice.peer).at(-1)).toEqual({ type: "bet.rejected", opId: "op1", reason: "invalid" });
    expect(room.logs.lines.at(-1)).toMatchObject({
      origin: { trigger: "message" },
      level: "error",
      message: "room save failed",
    });
    expect(viewOf(room.alice.peer).bets).toEqual([]);
  });

  it("保存できず、保存してある状態も戻せなければ、断る相手のルームもない", () => {
    // Arrange
    const room = betting();
    room.store.fail = true;
    room.store.room = undefined;
    const sent = room.alice.peer.sent.length;

    // Act
    say(room, room.alice.peer, place("op1"));

    // Assert
    expect(room.alice.peer.sent).toHaveLength(sent);
    expect(room.service.peek()).toBeNull();
  });

  it("処理の途中で投げたら書いて、保存してある状態に戻す", () => {
    // Arrange: ボブの回線が切れかけていて、送ると投げる
    const room = betting();
    room.bob.peer.broken = true;

    // Act
    say(room, room.alice.peer, place("op1"));

    // Assert
    expect(room.logs.lines.at(-1)).toMatchObject({
      origin: { trigger: "message" },
      level: "error",
      message: "room message failed",
    });
    expect(room.service.peek()?.phase).toBe("betting");
  });
});

describe("アラーム", () => {
  it("受付を始めたら、締切時刻 + 猶予にアラームを入れ直す（その前は、作ったときに入れた、保存を消す時刻）", () => {
    // Act
    const room = betting();

    // Assert
    expect(room.alarm.calls).toEqual([CREATED + 10 * MINUTE, room.deadline + GRACE_MS]);
  });

  it("締切 + 猶予で鳴ったら締めて配り、アラームを保存を消す時刻（12時間後）に入れる", async () => {
    // Arrange
    const room = betting();
    room.clock.now = room.deadline + GRACE_MS;

    // Act
    await room.service.alarm();

    // Assert
    expect(viewOf(room.bob.peer).phase).toBe("locked");
    expect(room.alarm.calls.slice(2)).toEqual([room.deadline + GRACE_MS + 12 * HOUR]);
    expect(room.logs.lines.at(-1)).toMatchObject({ origin: { trigger: "alarm" }, message: "betting locked" });
  });

  it("受付中に賭けても、締め切りのアラームは入れ直さない", () => {
    // Arrange
    const room = betting();
    const before = [...room.alarm.calls];

    // Act
    say(room, room.bob.peer, place("op1"));

    // Assert
    expect(room.store.room).toMatchObject({ saved: { room: { context: { bets: [{ opId: "op1" }] } } } });
    expect(room.alarm.calls).toEqual(before);
  });

  it("保存を消す時刻のアラームは、操作のたびには入れ直さない（書く行を増やさない）", () => {
    // Arrange
    const room = lobby();
    const before = [...room.alarm.calls];

    // Act
    room.clock.now += 5 * MINUTE;
    go(room, room.alice.peer, { kind: "startGame" });
    go(room, room.alice.peer, { kind: "changeArtist", artistId: "artist-a" });

    // Assert
    expect(before).toEqual([CREATED + 10 * MINUTE]);
    expect(room.alarm.calls).toEqual(before);
  });

  it("保存を消す時刻より前に鳴ったら、消さずに、最後の操作から数え直した時刻に入れ直す", async () => {
    // Arrange: 作って10分後に鳴る。その間に2人が入っているので、消すのは最後の操作の12時間後
    const room = lobby();
    room.clock.now += 5 * MINUTE;
    go(room, room.alice.peer, { kind: "startGame" });
    const touched = room.clock.now;
    room.clock.now = CREATED + 10 * MINUTE;

    // Act
    await room.service.alarm();

    // Assert
    expect(room.store.cleared).toBe(0);
    expect(room.service.peek()).not.toBeNull();
    expect(room.alarm.calls.at(-1)).toBe(touched + 12 * HOUR);
  });

  it.each([
    { name: "誰も入っていないルームは10分", seats: 0, idle: 10 * MINUTE },
    { name: "誰かが入ったルームは12時間", seats: 1, idle: 12 * HOUR },
  ])("最後の操作から時間がたったら、保存ごと消す: $name", async ({ seats, idle }) => {
    // Arrange
    const room = created();
    const peers = Array.from({ length: seats }, () => seat(room, "アリス", "t1").peer);
    const early = setup(room.store.read());
    void early.service.start();
    early.clock.now = room.clock.now + idle - 1;
    room.clock.now += idle;

    // Act
    await early.service.alarm();
    await room.service.alarm();

    // Assert
    expect([early.store.cleared, early.service.peek() !== null]).toEqual([0, true]);
    expect(room.store.read()).toEqual({ room: undefined, data: undefined });
    expect(room.service.peek()).toBeNull();
    expect(peers.map((peer) => peer.closed)).toEqual(peers.map(() => ({ code: CLOSE_REFUSED, reason: "expired" })));
    expect(room.logs.lines.at(-1)).toEqual({
      origin: { trigger: "alarm" },
      level: "info",
      message: "room expired",
      fields: { phase: "lobby" },
    });
  });

  it("閉じたルームも、最後の操作から12時間は保存を残す（つないだままの端末が結果を見ている）", async () => {
    // Arrange
    const room = woke("終了");
    const peer = room.outbox.attach();
    room.service.connect(peer, savedPass.alice, "req-connect");
    say(room, peer, { type: "host.claim", takeover: false });
    go(room, peer, { kind: "close" });
    const closedAt = room.clock.now;

    // Act
    room.clock.now = closedAt + 12 * HOUR - 1;
    await room.service.alarm();
    const kept = room.store.cleared;
    room.clock.now = closedAt + 12 * HOUR;
    await room.service.alarm();

    // Assert
    expect(viewOf(peer).phase).toBe("closed");
    expect([kept, room.store.cleared]).toEqual([0, 1]);
  });

  it("消したあとは、同じ番号でルームを作れる", async () => {
    // Arrange
    const room = lobby();
    room.clock.now += 12 * HOUR;
    await room.service.alarm();

    // Act
    const made = room.service.create(DEFAULT_SETTINGS, "req-create");

    // Assert
    expect(made).toBe(true);
    expect(room.service.peek()).toMatchObject({ phase: "lobby" });
    expect(room.alarm.calls.at(-1)).toBe(room.clock.now + 10 * MINUTE);
  });

  it("消せなければ投げる（ランタイムがやり直す）", async () => {
    // Arrange
    const room = lobby();
    room.clock.now += 12 * HOUR;
    room.store.fail = true;

    // Act
    const alarm = room.service.alarm();

    // Assert
    await expect(alarm).rejects.toThrow("rows written limit");
  });

  it("早く鳴ったら、締めずにアラームを入れ直す", async () => {
    // Arrange
    const room = betting();
    room.clock.now = room.deadline + GRACE_MS - 1;
    const sent = room.bob.peer.sent.length;

    // Act
    await room.service.alarm();

    // Assert
    expect(room.bob.peer.sent).toHaveLength(sent);
    expect(room.alarm.calls.slice(1)).toEqual([room.deadline + GRACE_MS, room.deadline + GRACE_MS]);
  });

  it("ルームがなければ、鳴ったら保存先を空にするだけ", async () => {
    // Arrange
    const room = setup();
    void room.service.start();

    // Act
    await room.service.alarm();

    // Assert
    expect(room.store.cleared).toBe(1);
    expect(room.alarm.calls).toEqual([]);
    expect(room.logs.lines).toEqual([]);
  });

  it("鳴ったときに保存できなければ投げる（ランタイムがやり直す）", async () => {
    // Arrange
    const room = betting();
    room.clock.now = room.deadline + GRACE_MS;
    room.store.fail = true;

    // Act
    const alarm = room.service.alarm();

    // Assert
    await expect(alarm).rejects.toThrow("room save failed");
  });

  it("アラームを入れられなかったら書き、次に保存したときに入れ直す", async () => {
    // Arrange
    const room = lobby();
    go(room, room.alice.peer, { kind: "startGame" });
    go(room, room.alice.peer, { kind: "changeArtist", artistId: "artist-a" });
    go(room, room.alice.peer, { kind: "showTitle", songId: "a1" });
    room.alarm.fail = true;
    go(room, room.alice.peer, { kind: "betStart" });
    await settle();
    room.alarm.fail = false;
    const { deadline } = viewOf(room.alice.peer);

    // Act
    say(room, room.alice.peer, place("op1"));
    await settle();

    // Assert
    expect(room.logs.lines).toContainEqual(
      expect.objectContaining({ origin: { trigger: "message" }, level: "error", message: "room alarm failed" }),
    );
    expect(room.alarm.at).toBe(deadline! + GRACE_MS);
  });

  it("起きた直後は、何も変えない操作ではアラームに触らず、変えた操作で入れ直す", () => {
    // Arrange
    const room = woke("受付中");
    const peer = room.outbox.attach();
    room.service.connect(peer, savedPass.alice, "req-connect");

    // Act
    say(room, peer, { type: "bet.undo", opId: "u1", target: "no-such-op" });
    const untouched = [...room.alarm.calls];
    say(room, peer, place("op1"));

    // Assert
    expect(untouched).toEqual([]);
    expect(room.alarm.calls).toEqual([1_020_000 + GRACE_MS]);
  });
});

describe("作る（create）", () => {
  it("いまのデータセットを局面と一緒に置く", () => {
    // Arrange
    const room = setup();
    void room.service.start();

    // Act
    const made = room.service.create(DEFAULT_SETTINGS, "req-create");

    // Assert
    expect(made).toBe(true);
    expect(room.store.writes).toBe(2);
    expect(room.store.data).toEqual({ version: VERSION, datasets });
    expect(room.store.room).toMatchObject({
      saved: { room: { value: "lobby", context: { code: "1234" } } },
      touchedAt: room.clock.now,
      mark: { phase: "lobby", demo: false, host: null },
    });
    // 誰も入らないままなら、10分後に保存を消す
    expect(room.alarm.calls).toEqual([room.clock.now + 10 * MINUTE]);
    expect(room.logs.lines).toEqual([]);
  });

  it("作ったばかりの番号は使っている", () => {
    // Arrange
    const room = created();
    room.clock.now += 10 * MINUTE - 1;

    // Act
    const made = room.service.create(DEFAULT_SETTINGS, "req-create");

    // Assert
    expect(made).toBe(false);
    expect(room.store.writes).toBe(2);
  });

  it("誰も入らないまま10分たった番号は、作り直せる。つないでいた端末は切る", () => {
    // Arrange
    const room = created();
    const peer = room.outbox.attach();
    room.clock.now += 10 * MINUTE;

    // Act
    const made = room.service.create(DEFAULT_SETTINGS, "req-create2");

    // Assert
    expect(made).toBe(true);
    expect(peer.closed).toEqual({ code: CLOSE_REFUSED, reason: "replaced" });
    expect(room.logs.lines).toEqual([
      { origin: { requestId: "req-create2" }, level: "info", message: "room replaced", fields: { phase: "lobby" } },
    ]);
  });

  it("人のいる番号は、最後に保存した操作から12時間使っている", () => {
    // Arrange: 作って5分後にアリスが入った
    const room = created();
    room.clock.now += 5 * MINUTE;
    seat(room, "アリス", "t1");
    room.clock.now += 12 * HOUR - 1;

    // Act
    const early = room.service.create(DEFAULT_SETTINGS, "req-create");
    room.clock.now += 1;
    const late = room.service.create(DEFAULT_SETTINGS, "req-create");

    // Assert
    expect([early, late]).toEqual([false, true]);
  });

  it("戻したルームは、置いてあった最後の操作の時刻から数える", () => {
    // Arrange: 受付中の保存（最後の操作 1,000,000、2人）
    const room = woke("待機");
    room.clock.now = 1_000_000 + 12 * HOUR - 1;

    // Act
    const early = room.service.create(DEFAULT_SETTINGS, "req-create");
    room.clock.now += 1;
    const late = room.service.create(DEFAULT_SETTINGS, "req-create");

    // Assert
    expect([early, late]).toEqual([false, true]);
  });

  it("作り直したら、前のルームのアラームが鳴っても締めず、新しいルームの保存を消す時刻に入れ直す", async () => {
    // Arrange: 受付中のまま12時間たった（前のルームの締め切りのアラームが残っている）
    const room = betting();
    room.clock.now += 12 * HOUR;

    // Act
    const made = room.service.create(DEFAULT_SETTINGS, "req-create");
    await room.service.alarm();

    // Assert
    expect(made).toBe(true);
    expect(room.service.peek()).toMatchObject({ phase: "lobby" });
    expect(room.alarm.calls.at(-1)).toBe(room.clock.now + 10 * MINUTE);
  });

  it("書けなければ投げ、前のルームはそのまま残る", () => {
    // Arrange
    const room = lobby();
    go(room, room.alice.peer, { kind: "startGame" });
    go(room, room.alice.peer, { kind: "end" });
    go(room, room.alice.peer, { kind: "close" });
    room.store.fail = true;

    // Act
    const create = () => room.service.create(DEFAULT_SETTINGS, "req-create");

    // Assert
    expect(create).toThrow("rows written limit");
    expect(room.service.peek()?.phase).toBe("closed");
    expect(room.alice.peer.closed).toBeNull();
  });
});

describe("参加（join）とのぞく（peek）", () => {
  it("ルームがなければ見つからない", () => {
    // Arrange
    const room = setup();
    void room.service.start();

    // Act
    const result = room.service.join({ nickname: "アリス", teamId: "t1" }, "req-join");

    // Assert
    expect(result).toEqual({ error: "notFound" });
    expect(room.service.peek()).toBeNull();
  });

  it("参加したら保存して全員に配り、参加証を返す", () => {
    // Arrange
    const room = lobby();
    const { writes } = room.store;

    // Act
    const result = room.service.join({ nickname: "キャロル", teamId: "t3" }, "req-join");

    // Assert
    expect(result).toEqual({ pass: { code: "1234", memberId: expect.any(String), token: expect.any(String) } });
    expect(room.store.writes).toBe(writes + 1);
    expect(viewOf(room.bob.peer).members.map((member) => member.nickname)).toEqual(["アリス", "ボブ", "キャロル"]);
    expect(room.service.peek()?.teams.find((t) => t.id === "t3")?.memberCount).toBe(1);
  });

  it("始まったルームには参加できず、何も書かない", () => {
    // Arrange
    const room = lobby();
    go(room, room.alice.peer, { kind: "startGame" });
    const { writes } = room.store;

    // Act
    const result = room.service.join({ nickname: "キャロル", teamId: "t3" }, "req-join");

    // Assert
    expect(result).toEqual({ error: "started" });
    expect(room.store.writes).toBe(writes);
  });

  it("参加を保存できなければ投げる", () => {
    // Arrange
    const room = lobby();
    room.store.fail = true;

    // Act
    const join = () => room.service.join({ nickname: "キャロル", teamId: "t3" }, "req-join");

    // Assert
    expect(join).toThrow("room save failed");
    expect(room.logs.lines.at(-1)).toMatchObject({ origin: { requestId: "req-join" }, message: "room save failed" });
  });
});

describe("接続のエラー", () => {
  it("利用者の回線のエラーは warn で書く", () => {
    // Arrange
    const room = setup();

    // Act
    room.service.error(new Error("connection reset"));

    // Assert
    expect(room.logs.lines).toEqual([
      {
        origin: { trigger: "message" },
        level: "warn",
        message: "room connection error",
        fields: { error: expect.objectContaining({ name: "Error", message: "connection reset" }) },
      },
    ]);
  });
});

describe("歌唱中の同期", () => {
  /** 曲A1 を締めて、同期を始めたところ。`t0` は同期開始を押した時刻（曲の0秒）。出現は 3秒に2つ、12秒に1つ、曲の長さは 30秒。 */
  async function singing() {
    const room = betting();
    room.clock.now = room.deadline + GRACE_MS;
    await room.service.alarm();
    go(room, room.alice.peer, { kind: "syncStart" });
    return { ...room, t0: room.clock.now };
  }
  type SavedSync = { startedAt: number; offsetMs: number; glows: { id: string }[] };
  const glowIds = (peer: FakePeer) => viewOf(peer).sync!.glows.map((glow) => glow.id);
  const syncSaved = (room: Setup) =>
    (room.store.room as { saved: { room: { context: { sync: SavedSync } } } }).saved.room.context;

  it("同期開始は、曲の0秒にした時刻を保存して全部の端末に配り、次の出現にアラームを入れる", covers("F24"), async () => {
    // Act
    const room = await singing();
    const expected = { startedAt: room.t0, offsetMs: 0, ended: false, glows: [] };

    // Assert
    expect(viewOf(room.alice.peer).sync).toMatchObject(expected);
    expect(viewOf(room.bob.peer).sync).toMatchObject(expected);
    expect(syncSaved(room).sync).toMatchObject({ startedAt: room.t0, offsetMs: 0 });
    expect(room.alarm.at).toBe(room.t0 + 3000 - GLOW_LEAD_MS);
  });

  it(
    "出現のアラームが鳴ったら、発光を保存して全部の端末に配り、次の出現にアラームを入れ直す",
    covers("F26"),
    async () => {
      // Arrange
      const room = await singing();
      room.clock.now = room.t0 + 1000;

      // Act
      await room.service.alarm();

      // Assert
      expect(glowIds(room.alice.peer)).toEqual(["o0", "o1"]);
      expect(glowIds(room.bob.peer)).toEqual(["o0", "o1"]);
      expect(syncSaved(room).sync.glows.map((glow) => glow.id)).toEqual(["o0", "o1"]);
      expect(room.alarm.at).toBe(room.t0 + 12_000 - GLOW_LEAD_MS);
    },
  );

  it("補正は保存して全部の端末に配り、アラームを入れ直す", covers("F25"), async () => {
    // Arrange
    const room = await singing();

    // Act
    go(room, room.alice.peer, { kind: "syncAdjust", deltaMs: -5000 });

    // Assert
    expect(viewOf(room.bob.peer).sync).toMatchObject({ startedAt: room.t0, offsetMs: -5000 });
    expect(syncSaved(room).sync).toMatchObject({ startedAt: room.t0, offsetMs: -5000 });
    expect(room.alarm.at).toBe(room.t0 + 3000 + 5000 - GLOW_LEAD_MS);
  });

  it(
    "歌唱中に Durable Object が再起動したら、過ぎた出現をまとめて配り、次の出現にアラームを掛け直す",
    covers("例外59"),
    async () => {
      // Arrange: 補正 -1秒で同期中。休んでいるあいだに、最初の2つの出現（4秒）の光り始めを過ぎた
      const room = await singing();
      go(room, room.alice.peer, { kind: "syncAdjust", deltaMs: -1000 });
      room.clock.now = room.t0 + 5000;
      const again = reopen(room);

      // Act: 入れてあったアラームが、起きた Durable Object で鳴る
      await again.alarm();

      // Assert
      expect(viewOf(room.bob.peer).sync).toMatchObject({
        startedAt: room.t0,
        offsetMs: -1000,
        glows: [
          { id: "o0", wordId: "a-summer", at: room.t0 + 4000 },
          { id: "o1", wordId: "a-bike", at: room.t0 + 4000 },
        ],
      });
      expect(syncSaved(room).sync.glows.map((glow) => glow.id)).toEqual(["o0", "o1"]);
      expect(room.alarm.at).toBe(room.t0 + 12_000 + 1000 - GLOW_LEAD_MS);
    },
  );

  it("再起動のあとにつないだ端末にも、過ぎた出現を入れた局面を送る", covers("例外59"), async () => {
    // Arrange
    const room = await singing();
    room.clock.now = room.t0 + 5000;
    const again = reopen(room);
    const peer = new FakePeer();

    // Act
    again.connect(peer, room.bob.pass, "req-connect");

    // Assert
    expect(glowIds(peer)).toEqual(["o0", "o1"]);
  });

  it("再起動のあとにつないだ端末にも、次の差分で出現が二重に入らない", covers("例外59"), async () => {
    // Arrange: 休止中に2つ過ぎてから端末がつなぎ、12秒の出現の光り始め（10秒）に鳴る
    const room = await singing();
    room.clock.now = room.t0 + 5000;
    const peer = room.outbox.attach();
    reopen(room).connect(peer, room.bob.pass, "req-connect");
    room.clock.now = room.t0 + 10_000;

    // Act
    await reopen(room).alarm();

    // Assert
    expect(glowIds(peer)).toEqual(["o0", "o1", "o2"]);
  });

  it("再起動しても、知らせた出現は二重に入らない", covers("例外59", "例外58"), async () => {
    // Arrange: 最初の2つを配ったあとで再起動し、12秒の出現の光り始め（10秒）に鳴る
    const room = await singing();
    room.clock.now = room.t0 + 1000;
    await room.service.alarm();
    room.clock.now = room.t0 + 10_000;
    const again = reopen(room);

    // Act
    await again.alarm();

    // Assert
    expect(glowIds(room.bob.peer)).toEqual(["o0", "o1", "o2"]);
    expect(room.alarm.at).toBe(room.t0 + 30_000);
  });

  it("休止から起きたあとも、増えた出現だけを、前の番号から続く差分で配る", async () => {
    // Arrange
    const room = await singing();
    room.clock.now = room.t0 + 1000;
    await room.service.alarm();
    room.clock.now = room.t0 + 10_000;
    const again = reopen(room);

    // Act
    await again.alarm();

    // Assert
    expect(received(room.bob.peer).at(-1)).toMatchObject({ type: "room.patch", view: {}, glows: [{ id: "o2" }] });
    expect(chained(room.bob.peer)).toBe(true);
  });

  it("同期を終えたあとに残っていたアラームが鳴っても、何も光らせず何も配らない", covers("F28"), async () => {
    // Arrange
    const room = await singing();
    go(room, room.alice.peer, { kind: "syncEnd" });
    const before = received(room.bob.peer).length;
    room.clock.now = room.t0 + 1000;

    // Act
    await room.service.alarm();

    // Assert
    expect(received(room.bob.peer)).toHaveLength(before);
    expect(viewOf(room.bob.peer).sync).toMatchObject({ ended: true, glows: [] });
    expect(room.alarm.at).toBe(room.t0 + 12 * HOUR);
  });
});

describe("全員への局面", () => {
  it("端末が持っている局面からの差分で届き、あとからつないだ端末と同じ局面になる", () => {
    // Arrange
    const room = betting();
    say(room, room.bob.peer, place("b:1"));
    const peer = room.outbox.attach();

    // Act
    room.service.connect(peer, room.bob.pass, "req-connect");

    // Assert
    expect(received(room.bob.peer).filter((message) => message.type === "room.patch").length).toBeGreaterThan(3);
    expect(chained(room.bob.peer)).toBe(true);
    expect(viewOf(room.bob.peer)).toEqual(viewOf(peer));
  });
});
