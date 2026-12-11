/**
 * テストの組み立て。どのテストも本物の RoomCore を公開の操作（join、handle、deadline、save、restore）で動かして局面を作り、
 * 端末のテストは本物の store（atoms）に、その RoomCore が作った本物のメッセージを流す。手で局面（RoomView）を作らない。
 *
 * 偽物は外の境界だけ（test/fakes.ts の時計と ID、ここの `FakeNetwork` の WebSocket）。
 */
import { createStore } from "jotai/vanilla";
import { expect } from "vite-plus/test";
import * as atoms from "../src/client/atoms";
import type { Dataset } from "../src/shared/dataset";
import { DEFAULT_SETTINGS } from "../src/shared/rules";
import type { Chip, Settings } from "../src/shared/rules";
import type { AdminAction, ClientMessage, ServerMessage } from "../src/shared/protocol";
import { createRoomCore, restoreRoomCore } from "../src/server/room/service/room-core";
import type { RoomCore, RoomDeps } from "../src/server/room/service/room-core";
import type { Outgoing } from "../src/server/room/usecase/commands";
import type { SavedRoom } from "../src/server/room/usecase/saved";
import { datasets } from "./datasets";
import { roomDeps } from "./fakes";
import type { FakeClock } from "./fakes";

// データセットは test/datasets.ts に置く（RoomCore を読み込まずに使えるように。test/oracles が使う）
export { artistA, artistB, artistTie, datasets, sampleDatasets } from "./datasets";

/** 本物の RoomCore と、それに渡した偽の時計。 */
export type Room = { core: RoomCore; clock: FakeClock };
/** 作ったルームと、同じ時計と ID で戻すときに渡す deps。 */
type CreatedRoom = Room & { deps: RoomDeps };
/** 司会者の操作を送る関数。`by` で別の人からも送れる。 */
type HostGo = (action: AdminAction, by?: string) => Outgoing[];
/** アリス（司会者）とボブが入ったルーム。 */
type SeatedRoom = CreatedRoom & { alice: string; bob: string; host: string; go: HostGo };

/** 部屋番号 1234 のルームを作成。時計と ID は偽物、データセットは検査を通したもの。 */
export function createRoom(settings: Settings = DEFAULT_SETTINGS, sets: readonly Dataset[] = datasets): CreatedRoom {
  const { deps, clock } = roomDeps(sets);
  const core = createRoomCore(deps, { code: "1234", settings });
  return { core, deps, clock };
}

export function joinAs(core: RoomCore, nickname: string, teamId: string | null): string {
  const joined = core.join({ nickname, teamId });
  if ("error" in joined) throw new Error(`join failed: ${joined.error}`);
  return joined.pass.memberId;
}

/** `memberId` が司会者モードをオンにする（ほかの人がオンなら代わる）。司会者の操作はこのあとに送る。 */
export function claimHost(core: RoomCore, memberId: string): Outgoing[] {
  return core.handle(memberId, { type: "host.claim", takeover: true });
}

/** ルームに入って司会者モードをオンにする。返すのはメンバー ID。 */
export function joinAsHost(core: RoomCore, nickname: string, teamId: string | null): string {
  const id = joinAs(core, nickname, teamId);
  claimHost(core, id);
  return id;
}

/** いまの版番号を付けた司会者の操作。 */
export function admin(core: RoomCore, action: AdminAction): Extract<ClientMessage, { type: "admin" }> {
  return { type: "admin", expectedVersion: core.view().version, action };
}

/** `memberId` が司会者として操作を送る。`by` で別の人からも送れる。 */
export const hostGo =
  (core: RoomCore, memberId: string): HostGo =>
  (action, by = memberId) =>
    core.handle(by, admin(core, action));

export const place = (opId: string, wordId: string, amount: Chip): ClientMessage => ({
  type: "bet.place",
  opId,
  wordId,
  amount,
});
export const undoChip = (opId: string, target: string): ClientMessage => ({ type: "bet.undo", opId, target });

/** 組み立てを足さない（表の行で、そのままの局面を確かめるとき）。 */
export function asIs(): void {
  // 足すものがない
}

/**
 * 値が [low, high] に収まり、両端の `margin` の近くまで届く（乱数や揺らぎで散らす値が、決めた幅いっぱいに散ること）。
 * 散らす数が多いときに使う（どちらかの端に届かない確率が無視できるだけの数）。
 */
export function expectFills(values: readonly number[], low: number, high: number, margin: number): void {
  expect(Math.min(...values)).toBeGreaterThanOrEqual(low - 1e-9);
  expect(Math.max(...values)).toBeLessThanOrEqual(high + 1e-9);
  expect(Math.min(...values)).toBeLessThan(low + margin);
  expect(Math.max(...values)).toBeGreaterThan(high - margin);
}

/** 返したメッセージの種類。 */
export const types = (out: readonly Outgoing[]): ServerMessage["type"][] => out.map((each) => each.message.type);

/** 締切時刻 + 猶予まで時計を進め、アラームで締める。 */
export function lock(room: Room): Outgoing[] {
  room.clock.now = room.core.alarmAt()!;
  return room.core.deadline();
}

/** アリス（t1、司会者）とボブ（t2）が入ったロビー。`go` は司会者の操作。 */
export function lobbyRoom(settings = DEFAULT_SETTINGS, sets: readonly Dataset[] = datasets): SeatedRoom {
  const room = createRoom(settings, sets);
  const alice = joinAsHost(room.core, "アリス", "t1");
  const bob = joinAs(room.core, "ボブ", "t2");
  return { ...room, alice, bob, host: alice, go: hostGo(room.core, alice) };
}

/** さらに開始して、歌手を選んだ待機の局面。 */
export function startedRoom(
  settings = DEFAULT_SETTINGS,
  artistId = "artist-a",
  sets: readonly Dataset[] = datasets,
): SeatedRoom {
  const room = lobbyRoom(settings, sets);
  room.go({ kind: "startGame" });
  room.go({ kind: "changeArtist", artistId });
  return room;
}

/** さらに曲名を出して BETスタートまで進める。 */
export function bettingRoom(settings = DEFAULT_SETTINGS, artistId = "artist-a", songId = "a1"): SeatedRoom {
  const room = startedRoom(settings, artistId);
  room.go({ kind: "showTitle", songId });
  room.go({ kind: "betStart" });
  return room;
}

/** 賭け1つ: だれが、どの操作番号で、どのワードに、いくら。 */
export type PlacedBet = readonly [memberId: string, opId: string, wordId: string, amount: Chip];

/** 賭け1つを、だれ（アリスかボブ）が置くかで書いたもの。 */
export type SeatBet = readonly [seat: "alice" | "bob", opId: string, wordId: string, amount: Chip];

/** BETスタートのあと `bets` を置いて締めた局面（曲A1）。 */
export function lockedRoom(bets: readonly SeatBet[] = [], settings = DEFAULT_SETTINGS): SeatedRoom {
  const room = bettingRoom(settings);
  for (const [seat, opId, wordId, amount] of bets) room.core.handle(room[seat], place(opId, wordId, amount));
  lock(room);
  return room;
}

/** さらに開示した局面（曲A1。正解は「夏」×2.2 と「自転車」×14）。 */
export function revealedRoom(bets: readonly SeatBet[] = [], settings = DEFAULT_SETTINGS): SeatedRoom {
  const room = lockedRoom(bets, settings);
  room.go({ kind: "reveal" });
  return room;
}

type Playing = Room & { go: (action: AdminAction) => Outgoing[] };

/** 1曲を開示まで進める。待機中なら曲名表示、開示のあとなら次の曲から。`bets` は締める前に置く。 */
export function playSong(room: Playing, songId: string, bets: readonly PlacedBet[] = []): Outgoing[] {
  room.go(room.core.view().phase === "waiting" ? { kind: "showTitle", songId } : { kind: "nextSong", songId });
  room.go({ kind: "betStart" });
  for (const [member, opId, wordId, amount] of bets) room.core.handle(member, place(opId, wordId, amount));
  lock(room);
  return room.go({ kind: "reveal" });
}

/** Durable Object に書いた保存（JSON を通したもの）。 */
export const stored = (core: RoomCore): SavedRoom => JSON.parse(JSON.stringify(core.save()));

/** 保存（JSON を通したもの）から、同じ deps でルームを戻す。戻せなければ止める。 */
export function restoreFrom(room: Pick<ReturnType<typeof createRoom>, "deps">, saved: SavedRoom): RoomCore {
  const core = restoreRoomCore(room.deps, saved);
  if (!core) throw new Error("保存から戻せなかった");
  return core;
}

/** 偽の WebSocket でルームにつないだ端末。`store` は本物の atoms の store。 */
export class Terminal {
  readonly store = createStore();
  readonly memberId: string;
  /** ルームへ送った（WebSocket に載せた）メッセージ。切れているあいだに送ろうとしたものは載らない。 */
  readonly sent: ClientMessage[] = [];
  /** ルームから届いた（store に入れた）メッセージ。届いた順。 */
  readonly received: ServerMessage[] = [];
  open = false;
  private readonly network: FakeNetwork;
  /** 送ったが、まだルームに届いていない文字。 */
  private inFlight: string[] = [];

  constructor(network: FakeNetwork, memberId: string) {
    this.network = network;
    this.memberId = memberId;
    this.store.set(atoms.myId, memberId);
    this.store.set(atoms.outbox, {
      post: (message) => {
        // 本番の PartySocket も、切れているあいだの送信はためずに捨てる（maxEnqueuedMessages: 0）
        if (!this.open) return;
        this.sent.push(message);
        this.inFlight.push(JSON.stringify(message));
      },
    });
  }

  /** 送ったメッセージを（`count` を渡せば先の `count` 個だけ）ルームに届け、ルームの返事を（この端末を含む）端末に届ける。 */
  flush(count = this.inFlight.length): void {
    const texts = this.inFlight.slice(0, count);
    this.inFlight = this.inFlight.slice(count);
    for (const text of texts) this.network.send(this.memberId, JSON.parse(text) as ClientMessage);
  }

  /**
   * つながりが切れる。送ったうち先の `reached` 個はルームに届き（返事はこの端末に届かない）、残りは失われる。
   */
  drop({ reached = 0 } = {}): void {
    const texts = this.inFlight;
    this.inFlight = [];
    this.open = false;
    for (const text of texts.slice(0, reached)) this.network.send(this.memberId, JSON.parse(text) as ClientMessage);
    if (this.store.get(atoms.snapshot)) this.store.set(atoms.connection, "reconnecting");
  }

  /** つなぐ（つなぎ直す）。ルームはデータセットを局面より先に送る。 */
  reconnect(): void {
    this.open = true;
    this.store.set(atoms.connection, "syncing");
    this.receive(JSON.stringify(this.network.room.core.data()));
    this.receive(JSON.stringify(this.network.room.core.snapshot()));
  }

  /** 届いた文字を、本番と同じく JSON として読んで store に入れる。 */
  receive(text: string): void {
    // RoomCore は差分を作らない（差分にするのはサービス）
    const message = JSON.parse(text) as Exclude<ServerMessage, { type: "room.patch" }>;
    this.received.push(message);
    this.store.set(atoms.receive, message);
  }
}

/**
 * 端末とルームのあいだの WebSocket の偽物。本物の RoomCore と、つないだ端末の本物の store をつなぐ。
 * ルーム側は src/server/room.server.ts と同じに振る舞う: つないだらデータセットと局面を送り、返したメッセージは宛先
 * （全員かメンバー）で振り分ける。端末側は src/client/session.ts と同じに、つないだら syncing、切れたら reconnecting にする。
 * メッセージは本番と同じく JSON の文字として渡す。保存（Durable Object の storage）とアラームは持たない（`alarm` で締める）。
 */
export class FakeNetwork {
  readonly terminals: Terminal[] = [];
  readonly room: Room;
  constructor(room: Room) {
    this.room = room;
  }

  /** `memberId` の参加証で端末をつなぐ。同じ参加証で何度でもつなげる（別のタブ）。 */
  connect(memberId: string): Terminal {
    const terminal = new Terminal(this, memberId);
    this.terminals.push(terminal);
    terminal.reconnect();
    return terminal;
  }

  /** ルームが返したメッセージを、つながっている端末に宛先で振り分けて届ける。 */
  deliver(out: readonly Outgoing[]): void {
    for (const { to, message } of out) {
      const text = JSON.stringify(message);
      for (const terminal of this.terminals) {
        if (terminal.open && (to === "all" || to.memberId === terminal.memberId)) terminal.receive(text);
      }
    }
  }

  /** ほかの端末（またはつないでいないタブ）から `memberId` がメッセージを送り、ルームの返事を届ける。 */
  send(memberId: string, message: ClientMessage): void {
    this.deliver(this.room.core.handle(memberId, JSON.parse(JSON.stringify(message))));
  }

  /** `memberId` が司会者の操作を、いまの版番号で送る。 */
  go(memberId: string, action: AdminAction): void {
    this.send(memberId, admin(this.room.core, action));
  }

  /** 締切時刻 + 猶予まで時計を進め、アラームで締めた知らせを届ける。 */
  alarm(): void {
    this.deliver(lock(this.room));
  }
}
