/**
 * 端末とルームのつながり。届いたメッセージを store に入れ、つながりの状態を合わせ、
 * 切れたことに気づいてつなぎ直すか、あきらめて知らせるかを決める。ほかの判断は atoms にある。
 *
 * WebSocket（PartySocket）、画面の表示の切り替え（document）、ネットワークの戻り（online）、ping の間隔のタイマーは
 * session.ts がつなぎ、ここへは起きたことだけを渡す。
 *
 * つながりの問題のうち、直すべきもの（ふつうでない close の番号、一度もつながらない、つなぎ直しが続けて失敗する）だけを
 * `report` で知らせる。スリープや電波の切り替えで切れてつなぎ直すだけのとき（1006 など）は知らせない。参加証を断られた（4001）
 * ことはルームが `room connection refused` に書くので、端末からは知らせない。
 *
 * 切れたあとにつなぎ直せたときは、切れてからつながるまでの時間と試した回数を、失敗ではない見本として知らせる（`recovered`）。
 * サーバーから届いたものが決まった形（JSON で、知っている `type`）でなければ、中身は添えずに、わけだけを 1 回知らせて捨てる。
 */
import * as v from "valibot";
import { createRoomStore } from "./room-store";
import type { Store } from "./store";
import { CLOSE_REFUSED } from "../shared/protocol";
import type { ClientMessage, ServerMessage } from "../shared/protocol";
import * as atoms from "./atoms";
import type { Problem } from "./report";
import { stageChange } from "./transition";
import type { StageChange } from "./transition";
import { patched, stageOf } from "./view-update";

/** これより長く裏に回っていたら、戻ったときにつなぎ直す。 */
const SLEEP_MS = 5000;
/** ping や操作の返事をこれだけ待っても何も届かなければ、切れているとみなす。 */
const REPLY_MS = 4000;
/** 最初の接続をこの回数だけ試してだめなら、あきらめて知らせる。 */
const FIRST_TRIES = 3;
/** つながっていた端末が、続けてこの回数だけつなぎ直せなければ、サーバーへ知らせる（つなぎ直しは PartySocket が続ける）。 */
const RECONNECT_REPORT = 5;
/**
 * 知らせる close の番号。決まりに合わないデータ（1002、1003、1007）、決まりに反した（1008）、大きすぎる（1009）、
 * 拡張がない（1010）、サーバーの中の誤り（1011）。ふつうに閉じた（1000、1001）、わけのない切断（1005、1006）、
 * サーバーの再起動（1012〜1014）は、つなぎ直せばよいので知らせない。
 */
const ABNORMAL_CLOSE: ReadonlySet<number> = new Set([1002, 1003, 1007, 1008, 1009, 1010, 1011]);

/** ルームの WebSocket（PartySocket）のうち、ここが使うところ。 */
type RoomSocket = {
  send: (data: string) => void;
  reconnect: () => void;
  close: () => void;
};

/**
 * ここが外から使うもの。`after` は `ms` ミリ秒あとに `fire` を呼ぶタイマー（返す関数で取り消す）。`clock` はいまの時刻（ミリ秒。
 * つなぎ直すまでの時間を測る）。
 */
export type LinkDeps = {
  socket: RoomSocket;
  after: (ms: number, fire: () => void) => () => void;
  clock: () => number;
  /** 局面を store に入れる `update` を、`change` が付いていれば画面の切り替えにして流す（session.ts の showChange）。 */
  show: (change: StageChange | null, update: () => void) => void;
  /** つながりの問題をサーバーへ知らせる（reporter.ts の reportProblem）。 */
  report: (problem: Problem) => void;
  /** 次の描画の前に `fire` を呼ぶ */
  frame?: (fire: () => void) => void;
};

/** つながりに起きたこと。session.ts が WebSocket と document のイベントから呼ぶ。 */
export type RoomLink = {
  store: Store;
  /** WebSocket がつながった。 */
  opened: () => void;
  /** WebSocket に文字が届いた。 */
  received: (data: string) => void;
  /** WebSocket が切れた（`code` は close の番号）。 */
  closed: (code: number) => void;
  /** 画面を隠した、出した（`now` はそのときの時刻）。 */
  hidden: (now: number) => void;
  shown: (now: number) => void;
  /** ネットワークが戻った。 */
  online: () => void;
  /** つながっていて画面が出ているあいだ、ときどき呼ぶ。ping を送って、返事が来るかを見張る。 */
  beat: () => void;
  /** 見張りをやめる（WebSocket を閉じるのは呼ぶ側）。 */
  stop: () => void;
};

/** `memberId` の端末の store（渡さなければ作る）を、`socket` でルームとつなぐ。 */
export function linkRoom(
  memberId: string,
  { socket, after, clock, show, report, frame }: LinkDeps,
  store: Store = createRoomStore(memberId),
): RoomLink {
  store.set(atoms.myId, memberId);
  store.set(atoms.outbox, {
    post: (message: ClientMessage) => {
      socket.send(JSON.stringify(message));
    },
  });

  // スリープから戻った端末は、切れたことに気づかないまま「つながっている」と見せることがある。
  // しばらく裏に回っていたか、ネットワークが戻ったら、つなぎ直して局面を取り直す
  const wake = () => {
    const now = store.get(atoms.connection);
    // 最初の局面が届く前につなぎ直すと、それも失敗に数えてしまう。最初の接続は PartySocket に任せる
    if (now === "refused" || now === "unreachable" || !store.get(atoms.snapshot)) return;
    store.set(atoms.connection, "reconnecting");
    socket.reconnect();
  };
  let hiddenAt: number | null = null;

  // 画面が出たまま通信だけが切れると、切れた知らせが来ない。ping か操作の返事を待っているのに
  // 何も届かないまま時間がたったら、つなぎ直す
  let pinged = false;
  let overdue: (() => void) | undefined;
  const unset = () => {
    overdue?.();
    overdue = undefined;
  };
  const watch = () => {
    const waiting = pinged || store.get(atoms.awaitingReply);
    if (waiting) {
      overdue ??= after(REPLY_MS, () => {
        overdue = undefined;
        // 切れた知らせが来て、つなぎ直している途中なら PartySocket に任せる（途中のつなぎ直しを止めない）
        if (store.get(atoms.connection) !== "reconnecting") wake();
      });
    } else {
      unset();
    }
  };
  const unwatch = store.sub(atoms.awaitingReply, watch);

  // 賭けの知らせはフレームごとにまとめる
  let bets: Extract<ServerMessage, { type: "bet.applied" }>[] = [];
  const flush = () => {
    const batch = bets;
    bets = [];
    if (batch.length === 0) return;
    show(null, () => {
      for (const message of batch) store.set(atoms.receive, message);
    });
  };
  const enter = (message: ServerMessage) => {
    if (message.type !== "bet.applied" || !frame) {
      flush();
      return false;
    }
    if (bets.length === 0) frame(flush);
    bets.push(message);
    return true;
  };
  // 持っている局面の番号
  let rev: number | undefined;
  const take = (message: ServerMessage) => {
    if (enter(message)) return;
    const held = store.get(atoms.snapshot);
    if (message.type === "room.patch" && (held === null || rev !== message.base)) {
      wake();
      return;
    }
    const entered =
      message.type === "room.patch"
        ? ({
            type: "room.snapshot",
            serverNow: message.serverNow,
            view: patched(held!, message),
            rev: message.rev,
          } as const)
        : message;
    if (entered.type === "room.snapshot") ({ rev } = entered);
    // 局面が変わったときだけ、画面の切り替えにする
    const view = entered.type === "room.snapshot" ? entered.view : null;
    show(view && stageChange(store.get(atoms.stage), stageOf(view)), () => store.set(atoms.receive, entered));
  };

  let failures = 0;
  // つながっていた端末が、前につながってから続けて切れた回数と、最初に切れた時刻
  let drops = 0;
  let droppedAt = 0;
  // 決まった形でないメッセージを、もう知らせたか
  let malformed = false;
  const problem = (error: string, code: number, tries?: number) =>
    report({ kind: "socket", error, detail: { code, tries } });
  return {
    store,
    opened: () => {
      if (drops > 0) {
        const ms = Math.max(0, Math.round(clock() - droppedAt));
        report({ kind: "socket", error: "socket reconnected", detail: { recovered: true, ms, tries: drops } });
      }
      drops = 0;
      store.set(atoms.connection, "syncing");
    },
    received: (data) => {
      // 何か届いたなら、つながっている。返事待ちの時計を外し、まだ待つものがあれば掛け直す
      pinged = false;
      unset();
      if (data !== "pong") {
        const message = readMessage(data);
        if (typeof message === "string") {
          if (!malformed) report({ kind: "protocol", error: message });
          malformed = true;
        } else {
          take(message);
        }
      }
      watch();
    },
    closed: (code) => {
      if (store.get(atoms.connection) === "refused") return;
      if (ABNORMAL_CLOSE.has(code)) problem(`socket closed (${code})`, code);
      if (code === CLOSE_REFUSED) {
        store.set(atoms.connection, "refused");
        // もうつなぎ直さない
        socket.close();
      } else if (store.get(atoms.snapshot)) {
        store.set(atoms.connection, "reconnecting");
        if (drops === 0) droppedAt = clock();
        drops += 1;
        if (drops === RECONNECT_REPORT) problem(`socket reconnect failing (${code})`, code, drops);
      } else {
        failures += 1;
        if (failures >= FIRST_TRIES) {
          // 一度もつながらないまま続けても、待たせるだけ。知らせて、やり直しは利用者に任せる
          store.set(atoms.connection, "unreachable");
          socket.close();
          problem(`socket unreachable (${code})`, code, failures);
        }
      }
    },
    hidden: (now) => {
      hiddenAt = now;
    },
    shown: (now) => {
      if (hiddenAt !== null && now - hiddenAt > SLEEP_MS) wake();
    },
    online: wake,
    beat: () => {
      socket.send("ping");
      pinged = true;
      watch();
    },
    stop: () => {
      unwatch();
      unset();
    },
  };
}

/** サーバーが送るメッセージの種類（ServerMessage の type をすべて並べる。足りなければ型で落ちる）。 */
const SERVER_TYPES: Record<ServerMessage["type"], true> = {
  "room.data": true,
  "room.snapshot": true,
  "room.patch": true,
  "bet.applied": true,
  "bet.rejected": true,
  "admin.accepted": true,
  "admin.rejected": true,
  "host.busy": true,
};

/** 届いた文の外側の形（JSON のオブジェクトで、知っている `type`）。中の値は確かめない（重い。サーバーが同じ型から作る）。 */
const EnvelopeSchema = v.pipe(
  v.string(),
  v.parseJson(),
  v.looseObject({ type: v.picklist(Object.keys(SERVER_TYPES) as ServerMessage["type"][]) }),
);

/** 届いた文をメッセージにする。決まった形でなければ、知らせるわけ（中身は含めない）。 */
function readMessage(data: string): ServerMessage | string {
  const parsed = v.safeParse(EnvelopeSchema, data);
  if (parsed.success) return parsed.output as ServerMessage;
  return parsed.issues[0].type === "parse_json" ? "server message is not JSON" : "server message has unknown type";
}
