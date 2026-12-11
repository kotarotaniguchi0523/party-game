/**
 * ルームの Durable Object と WebSocket の入口（workerd の中の本物）。本物の Worker に HTTP と WebSocket でつなぎ、
 * 届いたメッセージ、閉じた理由、アラームの時刻、保存した回数だけを確かめる。
 * データセットは Worker に埋め込んだ本物（virtual:datasets。src/data から作る）で、歌手や曲の ID はそこから選ぶ。
 */
import { runInDurableObject } from "cloudflare:test";
import { env, exports as workerExports } from "cloudflare:workers";
import { datasets } from "virtual:datasets";
import { describe, expect, it } from "vite-plus/test";
import { applyBet, patched } from "../../src/client/view-update";
import { roomOf } from "../../src/server/room.server";
import { boardOf } from "../../src/shared/dataset";
import type { AdminAction, ClientMessage, Pass, RoomView, ServerMessage } from "../../src/shared/protocol";
import { DEFAULT_SETTINGS, GRACE_MS } from "../../src/shared/rules";
import type { Settings } from "../../src/shared/rules";
import { captureConsole, FakeAnalyticsEngine } from "../fakes";

// 型（cloudflare.config.ts の入口の型）では default が無いこともある形になる。テストの入口（entry.ts）は default を出す
const worker = workerExports.default!;
const origin = "https://example.com";
const upgrade = async (path: string, headers?: Record<string, string>) =>
  worker.fetch(`${origin}${path}`, { headers: { upgrade: "websocket", ...(headers ?? { origin }) } });

/** Worker に埋め込んだ本物のデータセットの、最初の歌手の最初の曲と、その盤面の最初のワード。 */
const artist = datasets[0]!;
const song = artist.songs[0]!;
const word = boardOf(artist, song)[0]!.id;

/** つないで、届いたメッセージを順に取り出せるようにする。`query` は URL に足す（接続の ID の `_pk` など）。 */
async function connect({ code, memberId, token }: Pass, query = "") {
  const response = await upgrade(`/parties/room/${code}?memberId=${memberId}&token=${token}${query}`);
  if (response.status !== 101) throw new Error(`WebSocket につながらない: ${response.status}`);
  const socket = response.webSocket!;
  const inbox: ServerMessage[] = [];
  /** 届いたメッセージ（届いた順）。 */
  const received: ServerMessage[] = [];
  let wake = () => {
    // 待っている人がいなければ、起こす相手もいない
  };
  // 差分は局面に入れて受け取る
  let view: RoomView | null = null;
  socket.addEventListener("message", (event) => {
    if (event.data === "pong") return;
    const sent = JSON.parse(String(event.data)) as ServerMessage;
    const message: ServerMessage =
      sent.type === "room.patch"
        ? { type: "room.snapshot", serverNow: sent.serverNow, view: patched(view!, sent), rev: sent.rev }
        : sent;
    if (message.type === "room.snapshot") ({ view } = message);
    if (message.type === "bet.applied" && view) view = applyBet(view, message);
    inbox.push(message);
    received.push(message);
    wake();
  });
  const closed = new Promise<number>((resolve) => {
    socket.addEventListener("close", (event) => resolve(event.code));
  });
  socket.accept();
  let barriers = 0;
  /** 次のメッセージが届いたら起こしてもらう。待つのはいつも1つだけ。 */
  const arrival = async () =>
    new Promise<void>((resolve) => {
      wake = resolve;
    });
  const client = {
    socket,
    closed,
    received,
    /** 届いた順のメッセージの種類。 */
    get arrived() {
      return received.map((message) => message.type);
    },
    send: (message: ClientMessage) => socket.send(JSON.stringify(message)),
    async next<T extends ServerMessage["type"]>(type: T): Promise<Extract<ServerMessage, { type: T }>> {
      for (;;) {
        const index = inbox.findIndex((message) => message.type === type);
        if (index !== -1) return inbox.splice(index, 1)[0] as Extract<ServerMessage, { type: T }>;
        await arrival();
      }
    },
    /**
     * ルームとの1往復（ロビーでも断られる賭けを送り、その却下を待つ）。1つの接続のメッセージは順に届くので、
     * これより前にこの接続へ送られたものは、すべて届いている。
     */
    async roundTrip() {
      barriers += 1;
      const opId = `barrier${barriers}`;
      client.send({ type: "bet.place", opId, wordId: "no-such-word", amount: 10 });
      for (;;) {
        const rejected = await client.next("bet.rejected");
        if (rejected.opId === opId) return;
      }
    },
  };
  return client;
}
type Client = Awaited<ReturnType<typeof connect>>;

/** 届いた賭けの却下の操作番号。 */
const rejectedOps = (client: Client) =>
  client.received.flatMap((message) => (message.type === "bet.rejected" ? [message.opId] : []));

/**
 * Durable Object の保存先（`storage.kv.put`）の計器。書いた回数を数える（書いた行は無料枠の1日10万行に数える、外への出力）。
 * `fail` にすると、書けなかったことにして投げる（無料枠を使い切ったときの「rows written limit」）。
 * 保存先の境界だけを差し替え、ルームの中身には触らない。
 */
async function meterStorage(code: string) {
  const stub = env.ROOM.get(env.ROOM.idFromName(code));
  const meter = { writes: 0, fail: false };
  await runInDurableObject(stub, (_, state) => {
    const { kv } = state.storage;
    const put = kv.put.bind(kv);
    kv.put = (key, value) => {
      if (meter.fail) throw new Error("rows written limit");
      meter.writes += 1;
      put(key, value);
    };
  });
  return meter;
}

/** サーバー関数のリクエスト ID（本番では cf-ray）の代わり。 */
const requestId = "ray-test";

/** 部屋番号 `code` のルームを作成。 */
async function createRoom(code: string, settings: Settings) {
  const room = await roomOf(code, requestId);
  await room.create(settings, requestId);
}

async function join(code: string, nickname: string, teamId: string) {
  const room = await roomOf(code, requestId);
  const result = await room.join({ nickname, teamId }, requestId);
  if ("error" in result) throw new Error(result.error);
  return result.pass;
}

/** ルームを作り、たろう（t1）とはなこ（t2）が入ってつなぎ、たろうが司会者モードをオンにした局面まで受け取った。 */
async function lobby(code: string, settings = DEFAULT_SETTINGS) {
  await createRoom(code, settings);
  const taro = await connect(await join(code, "たろう", "t1"));
  await taro.next("room.snapshot");
  const hanako = await connect(await join(code, "はなこ", "t2"));
  await hanako.next("room.snapshot");
  // はなこが入ったことの知らせ
  await taro.next("room.snapshot");
  taro.send({ type: "host.claim", takeover: false });
  const { view } = await taro.next("room.snapshot");
  await hanako.next("room.snapshot");
  return { taro, hanako, view };
}

/** たろうが司会者として操作を送り、2人に局面が届くのを待つ。 */
async function hostGo(room: { taro: Client; hanako: Client; view: RoomView }, action: AdminAction) {
  room.taro.send({ type: "admin", expectedVersion: room.view.version, action });
  const { view } = await room.taro.next("room.snapshot");
  room.view = view;
  await room.taro.next("admin.accepted");
  await room.hanako.next("room.snapshot");
}

/** さらに開始して、本物のデータセットの最初の曲で BETスタートまで進めた。 */
async function betting(code: string, settings = DEFAULT_SETTINGS) {
  const room = await lobby(code, settings);
  for (const action of [
    { kind: "startGame" },
    { kind: "changeArtist", artistId: artist.artist.id },
    { kind: "showTitle", songId: song.id },
    { kind: "betStart" },
  ] satisfies AdminAction[]) {
    // 操作は1つずつ、返事を待ってから送る
    await hostGo(room, action);
  }
  return room;
}

/**
 * `act` を流すあいだだけ、Worker の Analytics Engine のバインディングを `telemetry` に替える（ローカルの本物は書いた点を読めない）。
 * 終わったら（投げても）本物に戻す。
 */
async function withTelemetry<T>(telemetry: AnalyticsEngineDataset, act: () => Promise<T>): Promise<T> {
  const real = env.TELEMETRY;
  Object.assign(env, { TELEMETRY: telemetry });
  try {
    return await act();
  } finally {
    Object.assign(env, { TELEMETRY: real });
  }
}

describe("ルームの WebSocket の入口", () => {
  it.for<{ name: string; path: string; headers: Record<string, string> | undefined; status: number }>([
    { name: "よそのサイト", path: "/parties/room/0001", headers: { origin: "https://evil.example" }, status: 403 },
    { name: "Origin がない", path: "/parties/room/0001", headers: {}, status: 403 },
    // 部屋番号の形でない名前では、ルームを起こさない
    { name: "部屋番号の形でない", path: "/parties/room/abc", headers: undefined, status: 404 },
  ])("つなげない接続は断る: $name は $status", async ({ path, headers, status }) => {
    // Act
    const response = await upgrade(path, headers);

    // Assert
    expect(response.status).toBe(status);
  });

  it.for([
    { name: "WebSocket でないリクエストはルームを起こさずに 404", path: "/parties/room/0001", status: 404 },
    { name: "知らない party は 400", path: "/parties/nope/0001", status: 400 },
  ])("$name", async ({ path, status }) => {
    // Act
    const response = await worker.fetch(`${origin}${path}`);

    // Assert
    expect(response.status).toBe(status);
  });

  it("通した接続は、知らせの分母として Analytics Engine に 1 点だけ書き、断った接続は書かない", async () => {
    // Arrange
    const telemetry = new FakeAnalyticsEngine();
    const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1";

    // Act
    const response = await withTelemetry(telemetry, async () => {
      await upgrade("/parties/room/0005", { origin: "https://evil.example", "user-agent": iphone });
      return upgrade("/parties/room/0005", { origin, "user-agent": iphone });
    });

    // Assert
    expect(response.status).toBe(101);
    expect(telemetry.points).toEqual([
      {
        indexes: ["connect"],
        blobs: [
          "connect",
          "",
          "",
          "/room/:code",
          "",
          env.CF_VERSION_METADATA.id,
          env.CF_VERSION_METADATA.tag,
          "safari",
          "ios",
          "info",
          "",
          "",
          "production",
        ],
        doubles: [1, 0, 0, 0, 0],
      },
    ]);
  });

  it("Analytics Engine に書けなくても、接続はそのまま通す", async () => {
    // Act
    const noRoom = await withTelemetry(new FakeAnalyticsEngine({ down: true }), async () =>
      connect({ code: "0006", memberId: "x", token: "y" }),
    );

    // Assert
    await expect(noRoom.closed).resolves.toBe(4001);
  });

  it("ルームがない接続は 4001 で閉じる", async () => {
    // Act
    const noRoom = await connect({ code: "0002", memberId: "x", token: "y" });

    // Assert
    await expect(noRoom.closed).resolves.toBe(4001);
  });

  it("参加証が合わない接続は 4001 で閉じる", async () => {
    // Arrange
    await createRoom("0003", DEFAULT_SETTINGS);
    const pass = await join("0003", "たろう", "t1");

    // Act
    const wrong = await connect({ ...pass, token: "wrong" });

    // Assert
    await expect(wrong.closed).resolves.toBe(4001);
  });

  it("本人あての返事は参加証で確かめたメンバーにだけ届き、接続の ID をまねても受け取れない", async () => {
    // Arrange
    const code = "0004";
    await createRoom(code, DEFAULT_SETTINGS);
    const taroPass = await join(code, "たろう", "t1");
    const taro = await connect(taroPass);
    // 接続の ID（_pk）は端末が決められ、PartyServer はそれを札にも付ける
    const hanako = await connect(await join(code, "はなこ", "t2"), `&_pk=member:${taroPass.memberId}`);
    await taro.next("room.snapshot");
    await hanako.next("room.snapshot");

    // Act: ロビーでは賭けられないので、送った本人にだけ却下が返る
    taro.send({ type: "bet.place", opId: "taro", wordId: word, amount: 10 });
    const reply = await taro.next("bet.rejected");

    // Assert
    expect(reply).toMatchObject({ opId: "taro" });

    await hanako.roundTrip();

    expect(rejectedOps(hanako)).toEqual(["barrier1"]);
  });
});

describe("ルーム", () => {
  it("つながっているかの確かめ（ping）には pong を返す", async () => {
    // Arrange
    const code = "0012";
    await createRoom(code, DEFAULT_SETTINGS);
    const { memberId, token } = await join(code, "たろう", "t1");
    const { webSocket } = await upgrade(`/parties/room/${code}?memberId=${memberId}&token=${token}`);
    const socket = webSocket!;
    const pong = new Promise((resolve) => {
      socket.addEventListener("message", (event) => {
        if (event.data === "pong") resolve(event.data);
      });
    });
    socket.accept();

    // Act
    socket.send("ping");

    // Assert
    await expect(pong).resolves.toBe("pong");
  });

  it("ないルームはのぞけない", async () => {
    // Arrange
    const room = await roomOf("0010", requestId);

    // Act
    const peeked = await room.peek();

    // Assert
    expect(peeked).toBeNull();
  });

  it("ないルームには参加できない", async () => {
    // Arrange
    const room = await roomOf("0013", requestId);

    // Act
    const joined = await room.join({ nickname: "たろう", teamId: "t1" }, requestId);

    // Assert
    expect(joined).toEqual({ error: "notFound" });
  });

  it("空いている部屋番号ではルームを作れ、作ったルームはのぞける", async () => {
    // Arrange
    const room = await roomOf("0014", requestId);

    // Act
    const created = await room.create(DEFAULT_SETTINGS, requestId);

    // Assert
    expect(created).toBe(true);

    const peek = await room.peek();

    expect(peek?.teams).toHaveLength(3);
  });

  it("使われている部屋番号では作れない", async () => {
    // Arrange
    const room = await roomOf("0015", requestId);
    await room.create(DEFAULT_SETTINGS, requestId);

    // Act
    const created = await room.create(DEFAULT_SETTINGS, requestId);

    // Assert
    expect(created).toBe(false);
  });

  it("参加してつなぐと、盤面を描くデータが局面より先に届き、データに答えは入っていない", async () => {
    // Arrange
    const code = "0011";
    await createRoom(code, DEFAULT_SETTINGS);
    const pass = await join(code, "たろう", "t1");

    // Act
    const taro = await connect(pass);
    const { view } = await taro.next("room.snapshot");

    // Assert
    expect(view.phase).toBe("lobby");
    expect(taro.arrived.slice(0, 2)).toEqual(["room.data", "room.snapshot"]);

    const { datasets: sent } = await taro.next("room.data");

    expect(sent.map((each) => each.artist.id)).toEqual(datasets.map((each) => each.artist.id));
    expect(sent.flatMap((each) => each.songs).filter((each) => each.answers.length > 0)).toEqual([]);
  });

  it("参加は、つないでいる全員に配られる", async () => {
    // Arrange
    const code = "0016";
    await createRoom(code, DEFAULT_SETTINGS);
    const taro = await connect(await join(code, "たろう", "t1"));
    await taro.next("room.snapshot");

    // Act
    await join(code, "はなこ", "t2");

    // Assert
    const { view } = await taro.next("room.snapshot");

    expect(view.members).toHaveLength(2);
  });

  it("司会者の操作は全員に局面を配り、受け付けの知らせは送った人にだけ、局面のあとに届く", async () => {
    // Arrange
    const room = await lobby("0017");
    const { taro, hanako } = room;

    // Act
    taro.send({ type: "admin", expectedVersion: room.view.version, action: { kind: "startGame" } });
    await taro.next("admin.accepted");

    // Assert
    expect(taro.arrived.slice(-2)).toEqual(["room.snapshot", "admin.accepted"]);

    const { view } = await hanako.next("room.snapshot");

    expect(view.phase).toBe("waiting");

    await hanako.roundTrip();

    expect(hanako.arrived).not.toContain("admin.accepted");
  });

  it("司会者がいるときに別の人がオンにすると、その人にだけ今の司会者を知らせ、その人の操作は断る", async () => {
    // Arrange
    const room = await lobby("0045");
    const { taro, hanako } = room;

    // Act
    hanako.send({ type: "host.claim", takeover: false });
    const busy = await hanako.next("host.busy");
    hanako.send({ type: "admin", expectedVersion: room.view.version, action: { kind: "startGame" } });
    const rejected = await hanako.next("admin.rejected");

    // Assert
    expect(busy.hostId).toBe(room.view.hostId);
    expect(rejected.reason).toBe("notHost");

    await taro.roundTrip();

    expect(taro.arrived).not.toContain("host.busy");
  });

  it("置いた賭けは全員に配られる", async () => {
    // Arrange
    const { taro, hanako } = await betting("0018");

    // Act
    taro.send({ type: "bet.place", opId: "op1", wordId: word, amount: 100 });

    // Assert
    await expect(hanako.next("bet.applied")).resolves.toMatchObject({ teamId: "t1", coins: 900, demo: false });
  });

  it("形の合わないメッセージは返事をせずに捨て、次の操作はそのまま通る", async () => {
    // Arrange
    const { taro } = await betting("0019");

    // Act
    taro.send({ type: "bet.place", opId: "op2", wordId: word, amount: 7 } as never);
    taro.send({ type: "bet.place", opId: "op3", wordId: word, amount: 10 });
    const applied = await taro.next("bet.applied");

    // Assert
    expect(applied).toMatchObject({ op: { kind: "place", bet: { opId: "op3" } } });
    expect(rejectedOps(taro)).toEqual([]);
  });

  it("BETスタートで、締切時刻 + 猶予の時刻に締め切りのアラームを掛ける", async () => {
    // Arrange
    const code = "0023";
    const { view } = await betting(code, { ...DEFAULT_SETTINGS, betSeconds: 15 });
    const stub = env.ROOM.get(env.ROOM.idFromName(code));

    // Act
    const alarm = await runInDurableObject(stub, async (_, state) => state.storage.getAlarm());

    // Assert
    expect(alarm).toBe(view.deadline! + GRACE_MS);
  });
});

describe("保存の後始末", () => {
  it("作ったルームには、誰も入らないままなら10分後に保存を消すアラームを入れる", async () => {
    // Arrange
    const code = "0071";
    const room = await roomOf(code, requestId);
    const before = Date.now();
    const minutes = 10 * 60 * 1000;

    // Act
    await room.create(DEFAULT_SETTINGS, requestId);
    const alarm = await runInDurableObject(env.ROOM.get(env.ROOM.idFromName(code)), async (_, state) =>
      state.storage.getAlarm(),
    );

    // Assert
    expect(alarm).toBeGreaterThanOrEqual(before + minutes);
    expect(alarm).toBeLessThanOrEqual(Date.now() + minutes);
  });

  it("戻せない保存は、起きたときに保存先ごと消す（アラームも消える）", async () => {
    // Arrange: 形の合わない保存とアラームが残っている
    const code = "0072";
    const stub = env.ROOM.get(env.ROOM.idFromName(code));
    await runInDurableObject(stub, async (_, state) => {
      state.storage.kv.put("room", { saved: "broken" });
      state.storage.kv.put("data", { version: "old", datasets: [] });
      await state.storage.setAlarm(Date.now() + 60 * 60 * 1000);
    });

    // Act
    const room = await roomOf(code, requestId);
    const peeked = await room.peek();
    const left = await runInDurableObject(stub, async (_, state) => ({
      room: state.storage.kv.get("room"),
      data: state.storage.kv.get("data"),
      alarm: await state.storage.getAlarm(),
    }));

    // Assert
    expect(peeked).toBeNull();
    expect(left).toEqual({ room: undefined, data: undefined, alarm: null });
  });
});

describe("保存と無料枠", () => {
  it("却下した賭けでは、ルームを書き直さない", async () => {
    // Arrange
    const code = "0020";
    const { taro } = await betting(code);
    const meter = await meterStorage(code);

    // Act
    taro.send({ type: "bet.place", opId: "bad", wordId: "nope", amount: 10 });
    const reply = await taro.next("bet.rejected");

    // Assert
    expect(reply).toMatchObject({ opId: "bad", reason: "invalid" });
    expect(meter.writes).toBe(0);
  });

  it("受け付けた賭けは1回だけ書く", async () => {
    // Arrange
    const code = "0024";
    const { taro, hanako } = await betting(code);
    const meter = await meterStorage(code);

    // Act
    taro.send({ type: "bet.place", opId: "op1", wordId: word, amount: 10 });
    await hanako.next("bet.applied");

    // Assert
    expect(meter.writes).toBe(1);
  });

  it("同じ操作番号の送り直しは書かない", async () => {
    // Arrange
    const code = "0025";
    const { taro } = await betting(code);
    taro.send({ type: "bet.place", opId: "op1", wordId: word, amount: 10 });
    await taro.next("bet.applied");
    const meter = await meterStorage(code);

    // Act
    taro.send({ type: "bet.place", opId: "op1", wordId: word, amount: 10 });
    await taro.next("bet.applied");

    // Assert
    expect(meter.writes).toBe(0);
  });

  it("書けなかった賭けは、送った人にだけ断る", async () => {
    // Arrange
    const code = "0021";
    const { taro } = await betting(code);
    const meter = await meterStorage(code);
    meter.fail = true;

    // Act
    taro.send({ type: "bet.place", opId: "lost", wordId: word, amount: 100 });
    const reply = await taro.next("bet.rejected");

    // Assert
    expect(reply).toMatchObject({ opId: "lost", reason: "invalid" });
  });

  it("書けなかった司会者の操作は、送った人にだけ断る", async () => {
    // Arrange
    const code = "0026";
    const { taro, view } = await betting(code);
    const meter = await meterStorage(code);
    meter.fail = true;

    // Act
    taro.send({ type: "admin", expectedVersion: view.version, action: { kind: "abort" } });
    const reply = await taro.next("admin.rejected");

    // Assert
    expect(reply).toMatchObject({ version: view.version, reason: "invalid" });
  });

  it("書けるようになれば続けられ、書けなかった操作は保存してある状態に戻してあり、ほかの人には配っていない", async () => {
    // Arrange
    const code = "0027";
    const { taro, hanako, view } = await betting(code);
    const meter = await meterStorage(code);
    meter.fail = true;
    const seen = hanako.arrived.length;
    taro.send({ type: "bet.place", opId: "lost", wordId: word, amount: 100 });
    await taro.next("bet.rejected");
    taro.send({ type: "admin", expectedVersion: view.version, action: { kind: "abort" } });
    await taro.next("admin.rejected");
    meter.fail = false;

    // Act
    taro.send({ type: "bet.place", opId: "op1", wordId: word, amount: 100 });

    // Assert: 書けなかった賭けは残高から引かれていない
    await expect(hanako.next("bet.applied")).resolves.toMatchObject({ op: { kind: "place" }, coins: 900 });
    expect(hanako.arrived.slice(seen)).toEqual(["bet.applied"]);
  });
});

describe("送り続ける接続", () => {
  /** 同じ参加証の2つの接続。 */
  async function twoConnections(code: string) {
    await createRoom(code, DEFAULT_SETTINGS);
    const pass = await join(code, "たろう", "t1");
    const calm = await connect(pass);
    await calm.next("room.snapshot");
    const flood = await connect(pass);
    await flood.next("room.snapshot");
    return { calm, flood };
  }

  it("ping はランタイムが答えてルームに届かないので、いくら送っても切られない", async () => {
    // Arrange
    const { calm } = await twoConnections("0022");

    // Act
    for (let i = 0; i < 200; i++) calm.socket.send("ping");
    calm.send({ type: "bet.place", opId: "calm", wordId: word, amount: 10 });

    // Assert
    await expect(calm.next("bet.rejected")).resolves.toMatchObject({ opId: "calm" });
  });

  it("メッセージを送り続ける接続は 1008 で切る", async () => {
    // Arrange
    const { flood } = await twoConnections("0028");

    // Act
    for (let i = 0; i < 200; i++) flood.send({ type: "bet.place", opId: `f${i}`, wordId: word, amount: 10 });

    // Assert
    await expect(flood.closed).resolves.toBe(1008);
  });

  it("送り続けた接続を切っても、ほかの接続はそのまま使える", async () => {
    // Arrange
    const { calm, flood } = await twoConnections("0029");
    for (let i = 0; i < 200; i++) flood.send({ type: "bet.place", opId: `f${i}`, wordId: word, amount: 10 });
    await flood.closed;

    // Act
    calm.send({ type: "member.update", nickname: "じろう" });

    // Assert
    const { view } = await calm.next("room.snapshot");

    expect(view.members[0]!.nickname).toBe("じろう");
  });
});

describe("ルームのログ", () => {
  /** 出した行のうち、確かめる項目（重さ、見出し、何が書かせたか、局面）だけ。 */
  type Entry = { level: string; message: string; room: string; requestId?: string; trigger?: string };
  const entries = (lines: Awaited<ReturnType<typeof captureConsole>>) =>
    lines.map(({ level, entry }) => ({ console: level, ...(entry as Entry) }));

  it("司会者の操作で局面が移ると info で1行ずつ書き、リクエスト ID の代わりにきっかけ（message）を付ける", async () => {
    // Arrange
    const code = "0040";
    const room = await lobby(code, { ...DEFAULT_SETTINGS, betSeconds: 15 });

    // Act
    const lines = await captureConsole(async () => {
      for (const action of [
        { kind: "startGame" },
        { kind: "changeArtist", artistId: artist.artist.id },
        { kind: "showTitle", songId: song.id },
        { kind: "betStart" },
        { kind: "abort" },
      ] satisfies AdminAction[]) {
        await hostGo(room, action);
      }
    });

    // Assert
    const base = { console: "log", level: "info", room: code, trigger: "message", environment: "production" };

    expect(entries(lines)).toEqual([
      expect.objectContaining({
        ...base,
        message: "game started",
        phase: "waiting",
        from: "lobby",
        round: 0,
        teams: 3,
        members: 2,
        songs: DEFAULT_SETTINGS.songCount,
        betSeconds: 15,
        initialCoins: DEFAULT_SETTINGS.initialCoins,
      }),
      expect.objectContaining({ ...base, message: "song title shown", phase: "titleShown", from: "waiting", round: 1 }),
      expect.objectContaining({ ...base, message: "betting opened", phase: "betting", round: 1, betSeconds: 15 }),
      expect.objectContaining({ ...base, message: "betting aborted", phase: "titleShown", from: "betting", round: 1 }),
    ]);
    expect(entries(lines).filter((entry) => "requestId" in entry)).toEqual([]);
  });

  it("終わったルームを同じ部屋番号で作り直すと、作り直させたリクエストの ID を付けて info で書く", async () => {
    // Arrange
    const code = "0041";
    const room = await lobby(code);
    for (const action of [{ kind: "startGame" }, { kind: "end" }, { kind: "close" }] satisfies AdminAction[]) {
      await hostGo(room, action);
    }
    const stub = await roomOf(code, "ray-create");

    // Act
    const lines = await captureConsole(async () => stub.create(DEFAULT_SETTINGS, "ray-create"));

    // Assert
    expect(entries(lines)).toEqual([
      expect.objectContaining({
        console: "log",
        level: "info",
        message: "room replaced",
        room: code,
        requestId: "ray-create",
        phase: "closed",
      }),
    ]);
  });

  it("参加を保存できなければ、呼んだリクエストの ID と例外（スタック）を付けて error で書く", async () => {
    // Arrange
    const code = "0042";
    await createRoom(code, DEFAULT_SETTINGS);
    const meter = await meterStorage(code);
    meter.fail = true;
    const stub = await roomOf(code, "ray-join");
    let failed = false;

    // Act
    const lines = await captureConsole(async () => {
      failed = await stub
        .join({ nickname: "たろう", teamId: "t1" }, "ray-join")
        .then(() => false)
        .catch(() => true);
    });

    // Assert
    expect(failed).toBe(true);
    expect(entries(lines)).toEqual([
      expect.objectContaining({
        console: "error",
        level: "error",
        message: "room save failed",
        room: code,
        requestId: "ray-join",
        error: expect.objectContaining({ message: "rows written limit", stack: expect.stringContaining("Error") }),
      }),
    ]);
  });

  it("賭けと、断ったメッセージは、本番（info）では書かない", async () => {
    // Arrange
    const { taro } = await betting("0043");

    // Act
    const lines = await captureConsole(async () => {
      taro.send({ type: "bet.place", opId: "op1", wordId: word, amount: 10 });
      await taro.next("bet.applied");
      taro.socket.send("not json");
      taro.send({ type: "bet.place", opId: "bad", wordId: "nope", amount: 10 });
      await taro.next("bet.rejected");
    });

    // Assert
    expect(lines).toEqual([]);
  });

  it("参加証とニックネームは、断った接続の行にも局面の行にも入らない", async () => {
    // Arrange
    const code = "0044";
    const secrets = ["ひみつのなまえ", "ないしょのなまえ", "wrong-token"];

    // Act
    const lines = await captureConsole(async () => {
      await createRoom(code, DEFAULT_SETTINGS);
      const taroPass = await join(code, "ひみつのなまえ", "t1");
      const hanakoPass = await join(code, "ないしょのなまえ", "t2");
      secrets.push(taroPass.token, hanakoPass.token);
      const refused = await connect({ ...taroPass, token: "wrong-token" });
      await refused.closed;
      const taro = await connect(taroPass);
      const { view } = await taro.next("room.snapshot");
      taro.send({ type: "member.update", nickname: "かくれた名前" });
      await taro.next("room.snapshot");
      taro.send({ type: "host.claim", takeover: false });
      await taro.next("room.snapshot");
      taro.send({ type: "admin", expectedVersion: view.version, action: { kind: "startGame" } });
      await taro.next("admin.accepted");
    });
    secrets.push("かくれた名前");

    // Assert
    const text = JSON.stringify(lines);

    expect(entries(lines).map((entry) => entry.message)).toEqual([
      "room connection refused",
      "host claimed",
      "game started",
    ]);
    expect(secrets.filter((secret) => text.includes(secret))).toEqual([]);
  });
});
