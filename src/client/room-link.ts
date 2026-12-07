/**
 * 端末とルームのつながり（設計の 6.3）。届いたメッセージを store に入れ、つながりの状態を合わせ、
 * 切れたことに気づいてつなぎ直すか、あきらめて知らせるかを決める。ほかの判断は atoms にある。
 *
 * WebSocket（PartySocket）、画面の表示の切り替え（document）、ネットワークの戻り（online）、ping の間隔のタイマーは
 * session.ts がつなぎ、ここへは起きたことだけを渡す。
 *
 * つながりの問題のうち、直すべきもの（ふつうでない close の番号、一度もつながらない、つなぎ直しが続けて失敗する）だけを
 * `report` で知らせる。スリープや電波の切り替えで切れてつなぎ直すだけのとき（1006 など）は知らせない。参加証を断られた（4001）
 * ことはルームが `room connection refused` に書くので、端末からは知らせない。
 */
import { createStore } from "jotai/vanilla";
import type { Store } from "jotai/vanilla";
import { CLOSE_REFUSED } from "../shared/protocol";
import type { ClientMessage, ServerMessage } from "../shared/protocol";
import * as atoms from "./atoms";
import type { Problem } from "./report";
import { stageChange } from "./transition";
import type { StageChange } from "./transition";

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

/** ここが外から使うもの。`after` は `ms` ミリ秒あとに `fire` を呼ぶタイマー（返す関数で取り消す）。 */
export type LinkDeps = {
  socket: RoomSocket;
  after: (ms: number, fire: () => void) => () => void;
  /** 局面を store に入れる `update` を、`change` が付いていれば画面の切り替えにして流す（session.ts の showChange）。 */
  show: (change: StageChange | null, update: () => void) => void;
  /** つながりの問題をサーバーへ知らせる（reporter.ts の reportProblem）。 */
  report: (problem: Problem) => void;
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

/** `memberId` の端末の store を作り、`socket` でルームとつなぐ。 */
export function linkRoom(memberId: string, { socket, after, show, report }: LinkDeps): RoomLink {
  const store = createStore();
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
    const waiting = pinged || store.get(atoms.pendingOps).length > 0 || store.get(atoms.adminBusy);
    if (waiting) {
      overdue ??= after(REPLY_MS, () => {
        overdue = undefined;
        wake();
      });
    } else {
      unset();
    }
  };
  const unwatch = [store.sub(atoms.pendingOps, watch), store.sub(atoms.adminBusy, watch)];

  let failures = 0;
  // つながっていた端末が、前につながってから続けて切れた回数
  let drops = 0;
  const problem = (error: string, code: number, tries?: number) =>
    report({ kind: "socket", error, detail: { code, tries } });
  return {
    store,
    opened: () => {
      drops = 0;
      store.set(atoms.connection, "syncing");
    },
    received: (data) => {
      // 何か届いたなら、つながっている。返事待ちの時計を外し、まだ待つものがあれば掛け直す
      pinged = false;
      unset();
      if (data !== "pong") {
        const message = JSON.parse(data) as ServerMessage;
        // 局面が変わったときだけ、画面の切り替えにする
        const change =
          message.type === "room.snapshot" ? stageChange(store.get(atoms.stage), atoms.stageOf(message.view)) : null;
        show(change, () => store.set(atoms.receive, message));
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
      for (const stopOne of unwatch) stopOne();
      unset();
    },
  };
}
