import { env, runInDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it } from "vite-plus/test";
import { roomOf } from "../../src/server/room.server";
import type { AdminAction, ClientMessage, Pass, ServerMessage } from "../../src/shared/protocol";
import { DEFAULT_SETTINGS } from "../../src/shared/rules";

const origin = "https://example.com";
const upgrade = (path: string, headers: Record<string, string> = { origin }) =>
  SELF.fetch(`${origin}${path}`, { headers: { upgrade: "websocket", ...headers } });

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
    const message = JSON.parse(String(event.data)) as ServerMessage;
    inbox.push(message);
    arrived.push(message.type);
    wake();
  });
  const closed = new Promise<number>((resolve) => socket.addEventListener("close", (event) => resolve(event.code)));
  socket.accept();
  return {
    closed,
    arrived,
    send: (message: ClientMessage) => socket.send(JSON.stringify(message)),
    async next<T extends ServerMessage["type"]>(type: T): Promise<Extract<ServerMessage, { type: T }>> {
      for (;;) {
        const index = inbox.findIndex((message) => message.type === type);
        if (index >= 0) return inbox.splice(index, 1)[0] as Extract<ServerMessage, { type: T }>;
        await new Promise<void>((resolve) => (wake = resolve));
      }
    },
  };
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
    expect((await SELF.fetch(`${origin}/parties/room/0001`)).status).toBe(404);
    expect((await SELF.fetch(`${origin}/parties/nope/0001`)).status).toBe(400);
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
    const pong = new Promise((resolve) =>
      socket.addEventListener("message", (event) => event.data === "pong" && resolve(event.data)),
    );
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
