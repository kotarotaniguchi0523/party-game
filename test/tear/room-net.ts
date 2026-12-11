/**
 * tear のモデル（test/tear/*.tear.ts）が共有する組み立て。本物のルームのサービス（RoomService）と、本物の store と
 * linkRoom を持つ端末を、偽の WebSocket でつなぐ。偽物は外の境界だけ（保存先、アラーム、時計、ID、WebSocket）。
 *
 * 網は端末ごとに2本の列: `up`（端末からルーム）と `down`（ルームから端末）。どの文字をいつ届けるか、いつ切れるか、
 * いつつなぎ直すか、いつルームが休止から起き直すかは、モデルの操作（`netAct`）で tear が選ぶ。
 */
import { choice } from "@anomaly/tear/mbt";
import type { Choice } from "@anomaly/tear/mbt";
import * as atoms from "../../src/client/atoms";
import { linkRoom } from "../../src/client/room-link";
import type { RoomLink } from "../../src/client/room-link";
import { restoreRoomCore } from "../../src/server/room/service/room-core";
import { createRoomService } from "../../src/server/room/service/room-service";
import type { RoomService } from "../../src/server/room/service/room-service";
import type { Peer, Who } from "../../src/server/room/service/ports";
import { parseStored } from "../../src/server/room/service/stored";
import type { Stored, StoredData } from "../../src/server/room/service/stored";
import type { Pass, RoomView } from "../../src/shared/protocol";
import { DEFAULT_SETTINGS } from "../../src/shared/rules";
import { datasets } from "../datasets";

const START = 1_000_000;

/** 端末1台と、それをルームにつなぐ偽の WebSocket。`up` と `down` は、まだ届いていない文字。 */
type Terminal = {
  pass: Pass;
  link: RoomLink;
  up: string[];
  down: string[];
  connected: boolean;
  peer: Peer | null;
  /** 何回目の接続か。前の接続のルーム側の口は、送っても届かない。 */
  session: number;
};

export type Net<Seat extends string> = {
  seats: readonly Seat[];
  service: RoomService;
  terminals: Record<Seat, Terminal>;
  peers: Peer[];
  /** ルームと端末の時計（同じ時刻を読む）。 */
  now: number;
  /** 保存の書き込みが失敗する（無料枠を使い切った）。 */
  failing: boolean;
  /** ルームが最後に頼んだアラームの時刻。 */
  alarmAt: number | null;
  /** Durable Object を休止から起こしたときと同じく、同じ保存とつないだままの接続で、サービスを作り直す。 */
  boot: () => RoomService;
  stored: () => Stored | undefined;
};

/** 網の操作。どのモデルも同じものを使う。 */
export type NetAct<Seat extends string> =
  | { op: "up"; seat: Seat }
  | { op: "down"; seat: Seat }
  | { op: "drop"; seat: Seat }
  | { op: "reconnect"; seat: Seat }
  | { op: "restart" }
  | { op: "failWrites"; on: boolean };

/** 何もしない（呼ばれても使わない口: 時計の繰り返し、つなぎ直しの合図、知らせ）。 */
export const ignore = (): void => undefined;

/** 端末につないだルーム側の接続。`session` 回目の接続のあいだだけ、送ったものが端末に届く。 */
function peerFor<Seat extends string>(net: Net<Seat>, terminal: Terminal, session: number): Peer {
  let who: Who | null = null;
  const current = () => terminal.session === session && terminal.connected;
  return {
    get who() {
      return who;
    },
    remember: (next) => {
      who = next;
    },
    get open() {
      return current();
    },
    send: (text) => {
      if (current()) terminal.down.push(text);
    },
    close: () => {
      if (current()) drop(net, terminal);
    },
  };
}

/** つながりが切れる。網の中の文字は失われる。 */
function drop<Seat extends string>(net: Net<Seat>, terminal: Terminal): void {
  if (!terminal.connected) return;
  terminal.connected = false;
  net.peers = net.peers.filter((each) => each !== terminal.peer);
  terminal.peer = null;
  terminal.up = [];
  terminal.down = [];
  terminal.link.closed(1006);
}

function connect<Seat extends string>(net: Net<Seat>, terminal: Terminal): void {
  terminal.connected = true;
  terminal.up = [];
  terminal.down = [];
  terminal.session += 1;
  const peer = peerFor(net, terminal, terminal.session);
  terminal.peer = peer;
  net.peers = [...net.peers, peer];
  terminal.link.opened();
  net.service.connect(peer, { memberId: terminal.pass.memberId, token: terminal.pass.token }, "req");
}

/** 網の中の文字を、なくなるまで届ける（組み立てに使う）。 */
export function drain<Seat extends string>(net: Net<Seat>): void {
  for (let moved = true; moved;) {
    moved = false;
    for (const seat of net.seats) {
      const t = net.terminals[seat];
      const text = t.up.shift();
      if (text !== undefined && t.peer) {
        net.service.message(t.peer, text);
        moved = true;
      }
      const back = t.down.shift();
      if (back !== undefined) {
        t.link.received(back);
        moved = true;
      }
    }
  }
}

/**
 * 部屋番号 1234 のルームを作り、`members` の人（名前とチーム）を入れ、`seats` の端末をつなぐ。`seatOf` は端末がどの人の
 * 参加証を使うか（同じ人の2つ目のタブは同じ参加証）。網はつないだあとで空にしてある。
 */
export async function openNet<Seat extends string, Name extends string>(
  members: readonly (readonly [Name, string | null])[],
  seats: readonly Seat[],
  seatOf: (seat: Seat) => Name,
): Promise<Net<Seat>> {
  let room: Stored | undefined;
  let data: StoredData | undefined;
  let ids = 0;
  const silent = { debug: ignore, info: ignore, warn: ignore, error: ignore };
  const net = {
    seats,
    peers: [],
    now: START,
    failing: false,
    alarmAt: null,
    stored: () => room,
  } as unknown as Net<Seat>;
  net.boot = () =>
    createRoomService({
      code: "1234",
      store: {
        read: () => ({ room: structuredClone(room), data: structuredClone(data) }),
        write: (next) => {
          if (net.failing) throw new Error("rows written limit");
          room = structuredClone(next);
        },
        create: (nextData, next) => {
          data = structuredClone(nextData);
          room = structuredClone(next);
        },
        clear: async () => {
          room = undefined;
          data = undefined;
        },
      },
      alarm: {
        set: async (at) => {
          net.alarmAt = at;
        },
      },
      outbox: {
        broadcast: (text) => {
          for (const peer of net.peers) peer.send(text);
        },
        peers: () => net.peers,
      },
      current: { version: "v1", datasets },
      now: () => net.now,
      newId: () => {
        ids += 1;
        return `id${ids}`;
      },
      log: () => silent,
    });
  net.service = net.boot();
  await net.service.start();
  net.service.create(DEFAULT_SETTINGS, "req");
  const passes = new Map<Name, Pass>();
  for (const [name, teamId] of members) {
    const joined = net.service.join({ nickname: name, teamId }, "req");
    if (!("pass" in joined)) throw new Error(`join failed: ${name}`);
    passes.set(name, joined.pass);
  }
  const terminals = {} as Record<Seat, Terminal>;
  for (const seat of seats) {
    const terminal = {
      pass: passes.get(seatOf(seat))!,
      up: [],
      down: [],
      connected: false,
      peer: null,
      session: 0,
    } as unknown as Terminal;
    terminal.link = linkRoom(terminal.pass.memberId, {
      socket: {
        send: (text) => {
          // 本番の PartySocket と同じく、切れているあいだの送信はためない（maxEnqueuedMessages: 0）
          if (terminal.connected) terminal.up.push(text);
        },
        reconnect: ignore,
        close: ignore,
      },
      after: () => ignore,
      clock: () => net.now,
      show: (_change, update) => update(),
      report: ignore,
    });
    terminal.link.store.set(atoms.clock, { read: () => net.now, repeat: () => ignore });
    terminals[seat] = terminal;
  }
  net.terminals = terminals;
  for (const seat of seats) connect(net, terminals[seat]);
  drain(net);
  return net;
}

/** 網の操作を行う。 */
export async function netAct<Seat extends string>(net: Net<Seat>, a: NetAct<Seat>): Promise<void> {
  switch (a.op) {
    case "restart":
      net.service = net.boot();
      await net.service.start();
      break;
    case "failWrites":
      net.failing = a.on;
      break;
    case "up": {
      const t = net.terminals[a.seat];
      const text = t.up.shift();
      if (text !== undefined && t.peer) net.service.message(t.peer, text);
      break;
    }
    case "down": {
      const t = net.terminals[a.seat];
      const text = t.down.shift();
      if (text !== undefined) t.link.received(text);
      break;
    }
    case "drop":
      drop(net, net.terminals[a.seat]);
      break;
    case "reconnect":
      if (!net.terminals[a.seat].connected) connect(net, net.terminals[a.seat]);
      break;
  }
}

/** いま選べる網の操作。届けるのを重く、切るのを軽くする。 */
export function netChoices<Seat extends string>(net: Net<Seat>, failing: boolean): Choice<NetAct<Seat>>[] {
  const out: Choice<NetAct<Seat>>[] = [];
  for (const seat of net.seats) {
    const t = net.terminals[seat];
    if (t.up.length > 0) out.push(choice<NetAct<Seat>>({ op: "up", seat }, 4));
    if (t.down.length > 0) out.push(choice<NetAct<Seat>>({ op: "down", seat }, 4));
    if (t.connected) out.push(choice<NetAct<Seat>>({ op: "drop", seat }));
    else out.push(choice<NetAct<Seat>>({ op: "reconnect", seat }, 3));
  }
  out.push(choice<NetAct<Seat>>({ op: "restart" }), choice<NetAct<Seat>>({ op: "failWrites", on: !failing }));
  return out;
}

/** 網が空いていて、どの端末もつながっている（届いていない返事がない）。 */
export const quiet = <Seat extends string>(net: Net<Seat>): boolean =>
  net.seats.every((seat) => {
    const t = net.terminals[seat];
    return t.connected && t.up.length === 0 && t.down.length === 0;
  });

/** ルームが保存した局面（保存から戻した本物のルームで作る）。 */
export function savedView<Seat extends string>(net: Net<Seat>): RoomView {
  const stored = parseStored(net.stored());
  const core = stored && restoreRoomCore({ datasets, now: () => net.now, newId: () => "x" }, stored.saved);
  if (!core) throw new Error("保存から戻せない");
  return core.view();
}
