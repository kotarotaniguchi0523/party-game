import { createStore } from "jotai/vanilla";
import type { Store } from "jotai/vanilla";
import { PartySocket } from "partysocket";
import { CLOSE_REFUSED } from "../shared/protocol";
import type { ClientMessage, Pass, ServerMessage } from "../shared/protocol";
import * as atoms from "./atoms";
import { showChange, stageChange } from "./transition";

/** これより長く裏に回っていたら、戻ったときにつなぎ直す。 */
const SLEEP_MS = 5000;
/** 画面が出ているあいだ、これごとに ping を送ってつながっているかを確かめる。 */
const PING_MS = 15_000;
/** ping や操作の返事をこれだけ待っても何も届かなければ、切れているとみなす。 */
const REPLY_MS = 4000;
/** 最初の接続をこの回数だけ試してだめなら、あきらめて知らせる。 */
const FIRST_TRIES = 3;

/**
 * 参加証でルームにつなぎ、そのルーム用の store を作る。届いたメッセージを store に入れ、
 * つながりの状態（設計の 6.3）を合わせる。切れたことに気づいてつなぎ直すか、あきらめて知らせるかもここで決める。
 * ほかの判断は atoms にある。
 */
export function openRoom(pass: Pass): { store: Store; close: () => void } {
  const store = createStore();
  store.set(atoms.myId, pass.memberId);

  const socket = new PartySocket({
    host: location.host,
    party: "room",
    room: pass.code,
    query: { memberId: pass.memberId, token: pass.token },
    // 切れている間の操作はためない。つなぎ直したら、届いた局面に合わせる
    maxEnqueuedMessages: 0,
  });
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
  const onVisibility = () => {
    if (document.visibilityState === "hidden") hiddenAt = Date.now();
    else if (hiddenAt !== null && Date.now() - hiddenAt > SLEEP_MS) wake();
  };
  document.addEventListener("visibilitychange", onVisibility);
  addEventListener("online", wake);

  // 画面が出たまま通信だけが切れると、切れた知らせが来ない。ping か操作の返事を待っているのに
  // 何も届かないまま時間がたったら、つなぎ直す
  let pinged = false;
  let overdue: ReturnType<typeof setTimeout> | undefined;
  const watch = () => {
    const waiting = pinged || store.get(atoms.pendingOps).length > 0 || store.get(atoms.adminBusy);
    if (waiting) {
      overdue ??= setTimeout(() => {
        overdue = undefined;
        wake();
      }, REPLY_MS);
    } else {
      clearTimeout(overdue);
      overdue = undefined;
    }
  };
  const unwatch = [store.sub(atoms.pendingOps, watch), store.sub(atoms.adminBusy, watch)];
  // 待つものがなくても、見ているあいだはときどき確かめる。サーバーは休止から起きずに pong を返す
  const beat = setInterval(() => {
    if (socket.readyState !== WebSocket.OPEN || document.visibilityState !== "visible") return;
    socket.send("ping");
    pinged = true;
    watch();
  }, PING_MS);

  let failures = 0;
  socket.addEventListener("open", () => store.set(atoms.connection, "syncing"));
  socket.addEventListener("message", (event) => {
    // 何か届いたなら、つながっている。返事待ちの時計を外し、まだ待つものがあれば掛け直す
    pinged = false;
    clearTimeout(overdue);
    overdue = undefined;
    if (event.data !== "pong") {
      const message = JSON.parse(String(event.data)) as ServerMessage;
      // 局面が変わったときだけ、画面の切り替えにする
      const change =
        message.type === "room.snapshot" ? stageChange(store.get(atoms.stage), atoms.stageOf(message.view)) : null;
      showChange(change, () => store.set(atoms.receive, message));
    }
    watch();
  });
  socket.addEventListener("close", (event) => {
    if (store.get(atoms.connection) === "refused") return;
    if (event.code === CLOSE_REFUSED) {
      store.set(atoms.connection, "refused");
      // もうつなぎ直さない
      socket.close();
    } else if (store.get(atoms.snapshot)) {
      store.set(atoms.connection, "reconnecting");
    } else {
      failures += 1;
      if (failures >= FIRST_TRIES) {
        // 一度もつながらないまま続けても、待たせるだけ。知らせて、やり直しは利用者に任せる
        store.set(atoms.connection, "unreachable");
        socket.close();
      }
    }
  });

  return {
    store,
    close: () => {
      document.removeEventListener("visibilitychange", onVisibility);
      removeEventListener("online", wake);
      for (const stop of unwatch) stop();
      clearInterval(beat);
      clearTimeout(overdue);
      socket.close();
    },
  };
}
