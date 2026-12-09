/**
 * ルームの出来事のログ（room/service/room-log.ts）。本物の RoomCore を公開の操作で動かし、返したもの（Outgoing）から書いた行を、
 * ログの出口（console）の偽物で確かめる。サービス（room/service/room-service.ts）も同じ関数を同じ順で呼ぶ（test/worker/party.test.ts）。
 */
import { describe, expect, it } from "vite-plus/test";
import { createLogger } from "../src/server/log.server";
import type { Outgoing } from "../src/server/room/usecase/commands";
import { logRejection, logTransitions, markOf, restoredMark, sharedView } from "../src/server/room/service/room-log";
import type { ClientMessage } from "../src/shared/protocol";
import { DEFAULT_SETTINGS } from "../src/shared/rules";
import { captureConsole } from "./fakes";
import {
  admin,
  bettingRoom,
  claimHost,
  createRoom,
  joinAs,
  lobbyRoom,
  lock,
  lockedRoom,
  place,
  playSong,
  revealedRoom,
  startedRoom,
} from "./fixtures";

type Seated = ReturnType<typeof lobbyRoom>;

/** ルームの手元の局面から `act` で返したものを、DO と同じく、全員に配る局面があれば移り変わりとして info で書く。 */
async function transitions(room: Seated, act: (room: Seated) => Outgoing[]) {
  const before = markOf(room.core.view());
  const out = act(room);
  const view = sharedView(out);
  return captureConsole(() => {
    if (view) logTransitions(createLogger("info", { room: "1234" }), before, view);
  });
}

/** 司会者（アリス）の操作を送る。 */
const hostDoes =
  (action: Parameters<Seated["go"]>[0]) =>
  (room: Seated): Outgoing[] =>
    room.go(action);

/** `arrange` で作ったルームで、さらに司会者が `actions` を順に送っておく。 */
const after =
  (arrange: () => Seated, ...actions: Parameters<Seated["go"]>[0][]) =>
  (): Seated => {
    const room = arrange();
    for (const action of actions) room.go(action);
    return room;
  };

/** 開始したあと、すぐ最終結果にしたルーム。 */
function finishedRoom(): Seated {
  const room = startedRoom();
  room.go({ kind: "end" });
  return room;
}

/** ボブが司会者を代わったロビー（断った操作のログはボブが送る）。 */
function bobHosts(): Seated {
  const room = lobbyRoom();
  claimHost(room.core, room.bob);
  return room;
}

const info = (message: string, fields: Record<string, unknown>) => ({
  level: "log",
  entry: { level: "info", message, room: "1234", ...fields },
});

describe("局面の移り変わりのログ", () => {
  it.for<{
    name: string;
    arrange: () => Seated;
    act: (room: Seated) => Outgoing[];
    message: string;
    fields: Record<string, unknown>;
  }>([
    {
      name: "開始",
      arrange: () => lobbyRoom(),
      act: hostDoes({ kind: "startGame" }),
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
    },
    {
      name: "曲名の表示",
      arrange: () => startedRoom(),
      act: hostDoes({ kind: "showTitle", songId: "a1" }),
      message: "song title shown",
      fields: { phase: "titleShown", round: 1, from: "waiting" },
    },
    {
      name: "BETスタート",
      arrange: after(startedRoom, { kind: "showTitle", songId: "a1" }),
      act: hostDoes({ kind: "betStart" }),
      message: "betting opened",
      fields: { phase: "betting", round: 1, from: "titleShown", betSeconds: DEFAULT_SETTINGS.betSeconds },
    },
    {
      name: "締め切り（賭けの数を付ける）",
      arrange: () => {
        const room = bettingRoom();
        room.core.handle(room.alice, place("op1", "a-summer", 10));
        room.core.handle(room.bob, place("op2", "a-bike", 50));
        return room;
      },
      act: lock,
      message: "betting locked",
      fields: { phase: "locked", round: 1, from: "betting", bets: 2 },
    },
    {
      name: "開示（賭けの数を付ける）",
      arrange: () => lockedRoom([["alice", "op1", "a-summer", 10]]),
      act: hostDoes({ kind: "reveal" }),
      message: "round revealed",
      fields: { phase: "revealed", round: 1, from: "locked", bets: 1 },
    },
    {
      name: "開示のあとの次の曲",
      arrange: () => revealedRoom(),
      act: hostDoes({ kind: "nextSong", songId: "a2" }),
      message: "song title shown",
      fields: { phase: "titleShown", round: 2, from: "revealed" },
    },
    {
      name: "受付中の中断",
      arrange: () => bettingRoom(),
      act: hostDoes({ kind: "abort" }),
      message: "betting aborted",
      fields: { phase: "titleShown", round: 1, from: "betting" },
    },
    {
      name: "受付終了のあとの中断",
      arrange: () => lockedRoom(),
      act: hostDoes({ kind: "abort" }),
      message: "betting aborted",
      fields: { phase: "titleShown", round: 1, from: "locked" },
    },
    {
      name: "曲名表示の取り消し",
      arrange: after(startedRoom, { kind: "showTitle", songId: "a1" }),
      act: hostDoes({ kind: "undo" }),
      message: "room phase changed",
      fields: { phase: "waiting", round: 0, from: "titleShown" },
    },
    {
      name: "開示の取り消し",
      arrange: () => revealedRoom(),
      act: hostDoes({ kind: "undo" }),
      message: "room phase changed",
      fields: { phase: "locked", round: 1, from: "revealed" },
    },
    {
      name: "開示のあとの歌手の変更",
      arrange: () => revealedRoom(),
      act: hostDoes({ kind: "changeArtist", artistId: "artist-b" }),
      message: "room phase changed",
      fields: { phase: "waiting", round: 1, from: "revealed" },
    },
    {
      name: "待機からの終了",
      arrange: () => startedRoom(),
      act: hostDoes({ kind: "end" }),
      message: "game finished",
      fields: { phase: "finished", round: 0, from: "waiting" },
    },
    {
      name: "開示のあとの終了（流した曲の数）",
      arrange: () => revealedRoom(),
      act: hostDoes({ kind: "end" }),
      message: "game finished",
      fields: { phase: "finished", round: 1, from: "revealed" },
    },
    {
      name: "最終結果の取り消し",
      arrange: finishedRoom,
      act: hostDoes({ kind: "undo" }),
      message: "room phase changed",
      fields: { phase: "waiting", round: 0, from: "finished" },
    },
    {
      name: "もう一度遊ぶ",
      arrange: finishedRoom,
      act: hostDoes({ kind: "playAgain" }),
      message: "game play again",
      fields: { phase: "lobby", round: 0, from: "finished" },
    },
    {
      name: "閉じる",
      arrange: finishedRoom,
      act: hostDoes({ kind: "close" }),
      message: "room closed",
      fields: { phase: "closed", round: 0, from: "finished" },
    },
  ])("$name は info の $message を1行", async ({ arrange, act, message, fields }) => {
    // Arrange
    const room = arrange();

    // Act
    const lines = await transitions(room, act);

    // Assert
    expect(lines).toEqual([info(message, fields)]);
  });

  it("最後の曲を開示したあとの最終結果は、流した曲の数を回にする", async () => {
    // Arrange
    const room = startedRoom({ ...DEFAULT_SETTINGS, songCount: 5 });
    for (const songId of ["a1", "a2", "a3"]) playSong(room, songId);
    room.go({ kind: "changeArtist", artistId: "artist-b" });
    for (const songId of ["b1", "b2"]) playSong(room, songId);

    // Act
    const lines = await transitions(room, hostDoes({ kind: "final" }));

    // Assert
    expect(lines).toEqual([info("game finished", { phase: "finished", round: 5, from: "revealed" })]);
  });

  it.for<{ name: string; arrange: () => Seated; act: (room: Seated) => Outgoing[]; lines: object[] }>([
    {
      name: "デモを開く",
      arrange: () => lobbyRoom(),
      act: hostDoes({ kind: "demoStart" }),
      lines: [info("demo started", { phase: "lobby", round: 0 })],
    },
    {
      name: "デモを閉じる",
      arrange: after(lobbyRoom, { kind: "demoStart" }),
      act: hostDoes({ kind: "demoEnd" }),
      lines: [info("demo ended", { phase: "lobby", round: 0 })],
    },
    {
      name: "開示から開いたデモ",
      arrange: () => revealedRoom(),
      act: hostDoes({ kind: "demoStart" }),
      lines: [info("demo started", { phase: "revealed", round: 1 })],
    },
    {
      name: "デモを開いたままの開始（デモを閉じてから開始の順）",
      arrange: after(lobbyRoom, { kind: "demoStart" }),
      act: hostDoes({ kind: "startGame" }),
      lines: [
        info("demo ended", { phase: "waiting", round: 0 }),
        info("game started", {
          phase: "waiting",
          round: 0,
          from: "lobby",
          teams: 3,
          members: 2,
          songs: DEFAULT_SETTINGS.songCount,
          betSeconds: DEFAULT_SETTINGS.betSeconds,
          initialCoins: DEFAULT_SETTINGS.initialCoins,
        }),
      ],
    },
    {
      name: "司会者が外れる",
      arrange: () => lobbyRoom(),
      act: (room) => room.core.handle(room.alice, { type: "host.release" }),
      lines: [info("host released", { phase: "lobby", round: 0 })],
    },
    {
      name: "いなかった司会者が付く",
      arrange: () => {
        const room = lobbyRoom();
        room.core.handle(room.alice, { type: "host.release" });
        return room;
      },
      act: (room) => room.core.handle(room.bob, { type: "host.claim", takeover: false }),
      lines: [info("host claimed", { phase: "lobby", round: 0 })],
    },
    {
      name: "受付中に司会者がほかの人に代わる",
      arrange: () => bettingRoom(),
      act: (room) => claimHost(room.core, room.bob),
      lines: [info("host taken over", { phase: "betting", round: 1 })],
    },
  ])("$name", async ({ arrange, act, lines }) => {
    // Arrange
    const room = arrange();

    // Act
    const written = await transitions(room, act);

    // Assert
    expect(written).toEqual(lines);
  });

  it.for<{ name: string; arrange: () => Seated; act: (room: Seated) => Outgoing[] }>([
    {
      name: "参加",
      arrange: () => lobbyRoom(),
      act: (room) => {
        const joined = room.core.join({ nickname: "キャロル", teamId: "t3" });
        return "out" in joined ? joined.out : [];
      },
    },
    { name: "設定の変更", arrange: () => lobbyRoom(), act: hostDoes({ kind: "updateSettings", settings: {} }) },
    { name: "チームの追加", arrange: () => lobbyRoom(), act: hostDoes({ kind: "addTeam" }) },
    {
      name: "待機中の歌手の変更",
      arrange: () => startedRoom(),
      act: hostDoes({ kind: "changeArtist", artistId: "artist-b" }),
    },
    {
      name: "賭け（全員に配るのは局面でなく賭けの知らせ）",
      arrange: () => bettingRoom(),
      act: (room) => room.core.handle(room.alice, place("op1", "a-summer", 10)),
    },
    {
      name: "デモの中の開示",
      arrange: after(lobbyRoom, { kind: "demoStart" }),
      act: hostDoes({ kind: "demoReveal" }),
    },
    { name: "断った操作", arrange: () => lobbyRoom(), act: hostDoes({ kind: "reveal" }) },
    { name: "締切の前のアラーム", arrange: () => bettingRoom(), act: (room) => room.core.deadline() },
    {
      name: "司会者がもう一度オンにする",
      arrange: () => lobbyRoom(),
      act: (room) => claimHost(room.core, room.alice),
    },
  ])("局面もデモの開閉も司会者も変わらないものは書かない: $name", async ({ arrange, act }) => {
    // Arrange
    const room = arrange();

    // Act
    const lines = await transitions(room, act);

    // Assert
    expect(lines).toEqual([]);
  });

  it("司会者を持たない前の要約（足す前に置いたもの）は、戻した局面の司会者で埋める", () => {
    // Arrange
    const room = lobbyRoom();
    claimHost(room.core, room.bob);
    const view = room.core.view();

    // Act
    const mark = restoredMark({ phase: "lobby", demo: false }, view);

    // Assert
    expect(mark).toEqual({ phase: "lobby", demo: false, host: room.bob });
  });

  it("置いた要約の司会者がいない（null）ときは、そのまま残す", () => {
    // Arrange
    const room = lobbyRoom();
    claimHost(room.core, room.bob);

    // Act
    const mark = restoredMark({ phase: "lobby", demo: false, host: null }, room.core.view());

    // Assert
    expect(mark.host).toBeNull();
  });

  it("要約を置いていなければ、戻した局面から作る", () => {
    // Arrange
    const room = lobbyRoom();

    // Act
    const mark = restoredMark(undefined, room.core.view());

    // Assert
    expect(mark).toEqual(markOf(room.core.view()));
  });

  it("全員に配る局面は、返したもののうち最後のもの", () => {
    // Arrange
    const room = lobbyRoom();
    const first = room.go({ kind: "addTeam" });
    const last = room.go({ kind: "startGame" });

    // Act
    const view = sharedView([...first, ...last]);

    // Assert
    expect(view?.phase).toBe("waiting");
  });

  it("送った人だけへの局面は、全員に配る局面に数えない", () => {
    // Arrange
    const room = lobbyRoom();
    const reply = room.core.handle(room.bob, { type: "member.update", teamId: "nope" });

    // Act
    const view = sharedView(reply);

    // Assert
    expect(view).toBeUndefined();
  });
});

describe("断ったメッセージのログ（検証の debug だけ）", () => {
  const debug = createLogger("debug", { room: "1234" });
  const rejected = (fields: Record<string, unknown>) => ({
    level: "log",
    entry: { level: "debug", message: "room message rejected", room: "1234", ...fields },
  });

  it.for<{
    name: string;
    arrange: () => Seated;
    message: (room: Seated) => ClientMessage;
    fields: Record<string, unknown>;
  }>([
    {
      name: "受付中でない賭け",
      arrange: () => lobbyRoom(),
      message: () => place("op1", "a-summer", 10),
      fields: { type: "bet.place", reason: "closed" },
    },
    {
      name: "盤面にないワード",
      arrange: () => bettingRoom(),
      message: () => place("op1", "no-such-word", 10),
      fields: { type: "bet.place", reason: "invalid" },
    },
    {
      name: "古い版の司会者の操作",
      arrange: bobHosts,
      message: () => ({ type: "admin", expectedVersion: 99, action: { kind: "startGame" } }),
      fields: { type: "admin", action: "startGame", reason: "stale" },
    },
    {
      name: "今はできない司会者の操作",
      arrange: bobHosts,
      message: (room) => admin(room.core, { kind: "reveal" }),
      fields: { type: "admin", action: "reveal", reason: "invalid" },
    },
    {
      name: "司会者でない人の操作",
      arrange: () => lobbyRoom(),
      message: (room) => admin(room.core, { kind: "addTeam" }),
      fields: { type: "admin", action: "addTeam", reason: "notHost" },
    },
    {
      name: "ほかの人が司会者のときに司会者モードをオンにする",
      arrange: () => lobbyRoom(),
      message: () => ({ type: "host.claim", takeover: false }),
      fields: { type: "host.claim", reason: "busy" },
    },
    {
      name: "ないチームへの移動",
      arrange: () => lobbyRoom(),
      message: () => ({ type: "member.update", teamId: "t9" }),
      fields: { type: "member.update", reason: "invalid" },
    },
  ])("$name は理由だけを1行", async ({ arrange, message, fields }) => {
    // Arrange
    const room = arrange();
    const sent = message(room);
    const out = room.core.handle(room.bob, sent);

    // Act
    const lines = await captureConsole(() => logRejection(debug, room.bob, sent, out));

    // Assert
    expect(lines).toEqual([rejected(fields)]);
  });

  it.for<{ name: string; arrange: () => Seated; message: (room: Seated) => ClientMessage }>([
    { name: "受け付けた賭け", arrange: () => bettingRoom(), message: () => place("op1", "a-summer", 10) },
    {
      name: "受け付けた司会者の操作",
      arrange: bobHosts,
      message: (room) => admin(room.core, { kind: "addTeam" }),
    },
    { name: "名前の変更", arrange: () => lobbyRoom(), message: () => ({ type: "member.update", nickname: "ボビー" }) },
  ])("$name は書かない", async ({ arrange, message }) => {
    // Arrange
    const room = arrange();
    const sent = message(room);
    const out = room.core.handle(room.bob, sent);

    // Act
    const lines = await captureConsole(() => logRejection(debug, room.bob, sent, out));

    // Assert
    expect(lines).toEqual([]);
  });

  it("ほかの人あての却下は、送った人の却下に数えない", async () => {
    // Arrange
    const room = lobbyRoom();
    const sent = place("op1", "a-summer", 10);
    const out = room.core.handle(room.alice, sent);

    // Act
    const lines = await captureConsole(() => logRejection(debug, room.bob, sent, out));

    // Assert
    expect(lines).toEqual([]);
  });

  it("本番（info）では書かない", async () => {
    // Arrange
    const room = lobbyRoom();
    const sent = place("op1", "a-summer", 10);
    const out = room.core.handle(room.bob, sent);

    // Act
    const lines = await captureConsole(() => logRejection(createLogger("info"), room.bob, sent, out));

    // Assert
    expect(lines).toEqual([]);
  });
});

describe("ログに入れないもの", () => {
  it("1ゲーム通しても、移り変わりと却下の行にニックネーム、メンバーの ID、参加証は入らない", async () => {
    // Arrange
    const { core, clock } = createRoom();
    const secrets = ["かくれた名前"];
    const seat = (nickname: string, teamId: string) => {
      const joined = core.join({ nickname, teamId });
      if ("error" in joined) throw new Error(joined.error);
      secrets.push(nickname, joined.pass.memberId, joined.pass.token);
      return joined.pass.memberId;
    };
    const host = seat("ひみつのホスト", "t1");
    const guest = seat("ないしょのゲスト", "t2");
    const steps: [string, () => ClientMessage][] = [
      [host, () => ({ type: "host.claim", takeover: false })],
      [host, () => admin(core, { kind: "demoStart" })],
      [guest, () => place("d1", "a-summer", 10)],
      [host, () => admin(core, { kind: "demoEnd" })],
      [guest, () => ({ type: "member.update", nickname: "かくれた名前" })],
      [guest, () => ({ type: "member.update", teamId: "t9" })],
      [host, () => admin(core, { kind: "startGame" })],
      [host, () => admin(core, { kind: "changeArtist", artistId: "artist-a" })],
      [host, () => admin(core, { kind: "showTitle", songId: "a1" })],
      [host, () => admin(core, { kind: "betStart" })],
      [guest, () => place("op1", "a-summer", 10)],
      [guest, () => place("op2", "no-such-word", 10)],
      [guest, () => ({ type: "admin", expectedVersion: 99, action: { kind: "reveal" } })],
    ];
    const log = createLogger("debug");
    let mark = markOf(core.view());
    const shared = (out: Outgoing[]) => {
      const view = sharedView(out);
      if (!view) return;
      logTransitions(log, mark, view);
      mark = markOf(view);
    };

    // Act
    const lines = await captureConsole(() => {
      for (const [memberId, message] of steps) {
        const sent = message();
        const out = core.handle(memberId, sent);
        logRejection(log, memberId, sent, out);
        shared(out);
      }
      clock.now = core.alarmAt()!;
      shared(core.deadline());
      shared(core.handle(host, admin(core, { kind: "reveal" })));
    });

    // Assert
    const text = JSON.stringify(lines);

    expect(lines.map((line) => (line.entry as { message: string }).message)).toEqual(
      expect.arrayContaining([
        "host claimed",
        "demo started",
        "game started",
        "betting locked",
        "round revealed",
        "room message rejected",
      ]),
    );
    expect(secrets.filter((secret) => text.includes(`"${secret}"`))).toEqual([]);
  });

  it("参加者が増えても、開始の行に入るのは人数だけ", async () => {
    // Arrange
    const room = lobbyRoom();
    joinAs(room.core, "キャロル", "t3");

    // Act
    const lines = await transitions(room, hostDoes({ kind: "startGame" }));

    // Assert
    expect(lines).toMatchObject([{ entry: { message: "game started", members: 3 } }]);
    expect(JSON.stringify(lines)).not.toMatch(/アリス|ボブ|キャロル/u);
  });
});
