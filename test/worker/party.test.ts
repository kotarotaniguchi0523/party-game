import { runInDurableObject } from "cloudflare:test";
import { env, exports as workerExports } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";
import { roomOf } from "../../src/server/room.server";
import type { AdminAction, ClientMessage, Pass, ServerMessage } from "../../src/shared/protocol";
import { DEFAULT_SETTINGS } from "../../src/shared/rules";

// 型（cloudflare.config.ts の入口の型）では default が無いこともある形になる。テストの入口（entry.ts）は default を出す
const worker = workerExports.default!;
const origin = "https://example.com";
const upgrade = (path: string, headers?: Record<string, string>) =>
  worker.fetch(`${origin}${path}`, { headers: { upgrade: "websocket", ...(headers ?? { origin }) } });

/** つないで、届いたメッセージを順に取り出せるようにする。`query` は URL に足す（接続の ID の `_pk` など）。 */
async function connect({ code, memberId, token }: Pass, query = "") {
  const response = await upgrade(`/parties/room/${code}?memberId=${memberId}&token=${token}${query}`);
  expect(response.status).toBe(101);
  const socket = response.webSocket!;
  const inbox: ServerMessage[] = [];
  /** 届いた順のメッセージの種類。 */
  const arrived: ServerMessage["type"][] = [];
  let wake = () => {};
  socket.addEventListener("message", (event) => {
    if (event.data === "pong") return;
    const message = JSON.parse(String(event.data)) as ServerMessage;
    inbox.push(message);
    arrived.push(message.type);
    wake();
  });
  const closed = new Promise<number>((resolve) => {
    socket.addEventListener("close", (event) => resolve(event.code));
  });
  socket.accept();
  return {
    socket,
    closed,
    arrived,
    send: (message: ClientMessage) => socket.send(JSON.stringify(message)),
    async next<T extends ServerMessage["type"]>(type: T): Promise<Extract<ServerMessage, { type: T }>> {
      for (;;) {
        const index = inbox.findIndex((message) => message.type === type);
        if (index !== -1) return inbox.splice(index, 1)[0] as Extract<ServerMessage, { type: T }>;
        // 次のメッセージが届いたら起こしてもらう。待つのはいつも1つだけ
        // oxlint-disable-next-line no-loop-func
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    },
  };
}

/** ルームの保存（`kv.put`）を数える。`fail` にすると、書けなかったことにして投げる。 */
async function watchPuts(code: string) {
  const stub = env.ROOM.get(env.ROOM.idFromName(code));
  const puts = { count: 0, fail: false };
  await runInDurableObject(stub, (_, state) => {
    const { kv } = state.storage;
    const put = kv.put.bind(kv);
    kv.put = (key, value) => {
      if (puts.fail) throw new Error("rows written limit");
      puts.count++;
      return put(key, value);
    };
  });
  return puts;
}

async function join(code: string, nickname: string, teamId: string) {
  const result = await (await roomOf(code)).join({ nickname, teamId });
  if ("error" in result) throw new Error(result.error);
  return result.pass;
}

describe("ルームの WebSocket の入口", () => {
  it("よそのサイトや Origin のない接続は 403 で断る", async () => {
    expect((await upgrade("/parties/room/0001", { origin: "https://evil.example" })).status).toBe(403);
    expect((await upgrade("/parties/room/0001", {})).status).toBe(403);
    // 部屋番号の形でない名前では、ルームを起こさない
    expect((await upgrade("/parties/room/abc")).status).toBe(404);
  });

  it("WebSocket でないリクエストはルームを起こさずに 404、知らない party は 400", async () => {
    expect((await worker.fetch(`${origin}/parties/room/0001`)).status).toBe(404);
    expect((await worker.fetch(`${origin}/parties/nope/0001`)).status).toBe(400);
  });

  it("ルームがない、または参加証が合わない接続は 4001 で閉じる", async () => {
    const noRoom = await connect({ code: "0002", memberId: "x", token: "y" });
    expect(await noRoom.closed).toBe(4001);

    await (await roomOf("0003")).create(DEFAULT_SETTINGS);
    const pass = await join("0003", "たろう", "t1");
    const wrong = await connect({ ...pass, token: "wrong" });
    expect(await wrong.closed).toBe(4001);
  });

  it("本人あての返事は参加証で確かめたメンバーにだけ届き、接続の ID をまねても受け取れない", async () => {
    const code = "0004";
    await (await roomOf(code)).create(DEFAULT_SETTINGS);
    const taroPass = await join(code, "たろう", "t1");
    const taro = await connect(taroPass);
    // 接続の ID（_pk）は端末が決められ、PartyServer はそれを札にも付ける
    const hanako = await connect(await join(code, "はなこ", "t2"), `&_pk=member:${taroPass.memberId}`);
    await taro.next("room.snapshot");
    await hanako.next("room.snapshot");

    // ロビーでは賭けられないので、送った本人にだけ却下が返る
    taro.send({ type: "bet.place", opId: "taro", wordId: "w01", amount: 10 });
    expect(await taro.next("bet.rejected")).toMatchObject({ opId: "taro" });
    // はなこへの返事より先に、たろうへの却下が混ざっていないこと
    hanako.send({ type: "bet.place", opId: "hanako", wordId: "w01", amount: 10 });
    expect(await hanako.next("bet.rejected")).toMatchObject({ opId: "hanako" });
  });
});

describe("ルーム", () => {
  it("つながっているかの確かめ（ping）には pong を返す", async () => {
    const code = "0012";
    await (await roomOf(code)).create(DEFAULT_SETTINGS);
    const { memberId, token } = await join(code, "たろう", "t1");
    const socket = (await upgrade(`/parties/room/${code}?memberId=${memberId}&token=${token}`)).webSocket!;
    const pong = new Promise((resolve) => {
      socket.addEventListener("message", (event) => {
        if (event.data === "pong") resolve(event.data);
      });
    });
    socket.accept();
    socket.send("ping");
    expect(await pong).toBe("pong");
  });

  it("使われている部屋番号では作れず、ないルームはのぞけない", async () => {
    const room = await roomOf("0010");
    expect(await room.peek()).toBeNull();
    expect(await room.join({ nickname: "たろう", teamId: "t1" })).toEqual({ error: "notFound" });
    expect(await room.create(DEFAULT_SETTINGS)).toBe(true);
    expect(await room.create(DEFAULT_SETTINGS)).toBe(false);
    expect((await room.peek())?.teams).toHaveLength(3);
  });

  it("参加してつなぐと局面が届き、賭けは全員に配られ、締め切りのアラームが合う", async () => {
    const code = "0011";
    await (await roomOf(code)).create({ ...DEFAULT_SETTINGS, betSeconds: 15 });
    const taro = await connect(await join(code, "たろう", "t1"));
    const first = await taro.next("room.snapshot");
    expect(first.view.phase).toBe("lobby");
    // 盤面を描くデータが局面より先に届き、答えは入っていない
    expect(taro.arrived.slice(0, 2)).toEqual(["room.data", "room.snapshot"]);
    const { datasets } = await taro.next("room.data");
    expect(datasets.map((dataset) => dataset.artist.id)).toContain("sample-a");
    expect(datasets.flatMap((dataset) => dataset.songs).every((song) => song.answers.length === 0)).toBe(true);

    const hanako = await connect(await join(code, "はなこ", "t2"));
    await hanako.next("room.snapshot");
    // 参加は全員に配られる
    expect((await taro.next("room.snapshot")).view.members).toHaveLength(2);

    let last = first.view;
    const admin = async (action: AdminAction) => {
      taro.send({ type: "admin", expectedVersion: last.version, action });
      await hanako.next("room.snapshot");
      last = (await taro.next("room.snapshot")).view;
      // 受け付けの知らせは、送った人にだけ局面のあとに届く
      await taro.next("admin.accepted");
    };

    await admin({ kind: "startGame" });
    await admin({ kind: "changeArtist", artistId: "sample-a" });
    await admin({ kind: "showTitle", songId: "s001" });
    await admin({ kind: "betStart" });
    expect(last.phase).toBe("betting");
    expect(hanako.arrived).not.toContain("admin.accepted");

    taro.send({ type: "bet.place", opId: "op1", wordId: "w01", amount: 100 });
    const applied = await hanako.next("bet.applied");
    expect(applied).toMatchObject({ teamId: "t1", coins: 900, demo: false });
    await taro.next("bet.applied");

    // 形の合わないメッセージは捨てられ、次の操作はそのまま通る
    taro.send({ type: "bet.place", opId: "op2", wordId: "w01", amount: 7 } as never);
    hanako.send({ type: "bet.place", opId: "op3", wordId: "nope", amount: 10 });
    expect(await hanako.next("bet.rejected")).toMatchObject({ opId: "op3", reason: "invalid" });

    // 締め切りはアラームに任せる
    const stub = env.ROOM.get(env.ROOM.idFromName(code));
    expect(await runInDurableObject(stub, (_, state) => state.storage.getAlarm())).toBe(last.deadline! + 3000);
  });
});

describe("保存と無料枠", () => {
  /** ルームを作り、2人で入って BETスタートまで進める。 */
  async function bettingRoom(code: string) {
    await (await roomOf(code)).create(DEFAULT_SETTINGS);
    const taro = await connect(await join(code, "たろう", "t1"));
    const hanako = await connect(await join(code, "はなこ", "t2"));
    await taro.next("room.snapshot");
    await hanako.next("room.snapshot");
    // はなこが入ったことの知らせ
    let version = (await taro.next("room.snapshot")).view.version;
    for (const action of [
      { kind: "startGame" },
      { kind: "changeArtist", artistId: "sample-a" },
      { kind: "showTitle", songId: "s001" },
      { kind: "betStart" },
    ] satisfies AdminAction[]) {
      taro.send({ type: "admin", expectedVersion: version, action });
      version = (await taro.next("room.snapshot")).view.version;
      await taro.next("admin.accepted");
      await hanako.next("room.snapshot");
    }
    return { taro, hanako };
  }

  it("却下した賭けと ping ではルームを書き直さず、受け付けた賭けだけを書く", async () => {
    const code = "0020";
    const { taro, hanako } = await bettingRoom(code);
    const puts = await watchPuts(code);
    taro.send({ type: "bet.place", opId: "bad", wordId: "nope", amount: 10 });
    expect(await taro.next("bet.rejected")).toMatchObject({ opId: "bad", reason: "invalid" });
    expect(puts.count).toBe(0);
    taro.send({ type: "bet.place", opId: "op1", wordId: "w01", amount: 10 });
    await hanako.next("bet.applied");
    expect(puts.count).toBe(1);
    // 同じ操作番号の送り直しも書かない
    taro.send({ type: "bet.place", opId: "op1", wordId: "w01", amount: 10 });
    await taro.next("bet.applied");
    await taro.next("bet.applied");
    expect(puts.count).toBe(1);
  });

  it("書けなかった操作は保存してある状態に戻し、送った人にだけ断って、ほかの人には配らない", async () => {
    const code = "0021";
    const { taro, hanako } = await bettingRoom(code);
    const puts = await watchPuts(code);
    puts.fail = true;
    const seen = hanako.arrived.length;
    taro.send({ type: "bet.place", opId: "lost", wordId: "w01", amount: 100 });
    expect(await taro.next("bet.rejected")).toMatchObject({ opId: "lost", reason: "invalid" });
    taro.send({ type: "admin", expectedVersion: 4, action: { kind: "abort" } });
    expect(await taro.next("admin.rejected")).toMatchObject({ version: 4, reason: "invalid" });

    // 書けるようになれば続けられ、書けなかった賭けは残高から引かれていない
    puts.fail = false;
    taro.send({ type: "bet.place", opId: "op1", wordId: "w01", amount: 100 });
    expect(await hanako.next("bet.applied")).toMatchObject({ op: { kind: "place" }, coins: 900 });
    expect(hanako.arrived.slice(seen)).toEqual(["bet.applied"]);
  });

  it("メッセージを送り続ける接続は 1008 で切り、ping は数えない", async () => {
    const code = "0022";
    await (await roomOf(code)).create(DEFAULT_SETTINGS);
    const pass = await join(code, "たろう", "t1");
    const calm = await connect(pass);
    await calm.next("room.snapshot");
    // ping はランタイムが答えてルームに届かないので、いくら送っても切られない
    for (let i = 0; i < 200; i++) calm.socket.send("ping");
    calm.send({ type: "bet.place", opId: "calm", wordId: "w01", amount: 10 });
    expect(await calm.next("bet.rejected")).toMatchObject({ opId: "calm" });

    const flood = await connect(pass);
    await flood.next("room.snapshot");
    for (let i = 0; i < 200; i++) flood.send({ type: "bet.place", opId: `f${i}`, wordId: "w01", amount: 10 });
    expect(await flood.closed).toBe(1008);
    // ほかの接続はそのまま使える
    calm.send({ type: "member.update", nickname: "じろう" });
    expect((await calm.next("room.snapshot")).view.members[0]!.nickname).toBe("じろう");
  });
});
