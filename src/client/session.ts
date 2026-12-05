import { createStore } from "jotai/vanilla";
import { PartySocket } from "partysocket";
import { CLOSE_REFUSED, type ClientMessage, type Pass, type ServerMessage } from "../shared/protocol";
import * as atoms from "./atoms";

/** これより長く裏に回っていたら、戻ったときにつなぎ直す。 */
const SLEEP_MS = 5000;
/** 操作の返事をこれだけ待っても来なければ、切れているとみなす。 */
const REPLY_MS = 4000;
/** 最初の接続をこの回数だけ試してだめなら、あきらめて知らせる。 */
const FIRST_TRIES = 3;

/**
 * 参加証でルームにつなぎ、そのルーム用の store を作る。届いたメッセージを store に入れ、
 * つながりの状態（設計の 6.3）を合わせるだけで、ほかの判断は atoms にある。
 */
export function openRoom(pass: Pass) {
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
  let overdue: ReturnType<typeof setTimeout> | undefined;
  store.set(atoms.outbox, { post: (message: ClientMessage) => socket.send(JSON.stringify(message)) });

  let failures = 0;
  socket.addEventListener("open", () => store.set(atoms.connection, "syncing"));
  socket.addEventListener("message", (event) => {
    store.set(atoms.receive, JSON.parse(String(event.data)) as ServerMessage);
    // 何か届いたなら、つながっている。返事待ちの時計を掛け直す
    clearTimeout(overdue);
    overdue = undefined;
    watch();
  });
  socket.addEventListener("close", (event) => {
    if (store.get(atoms.connection) === "refused") return;
    if (event.code === CLOSE_REFUSED) {
      store.set(atoms.connection, "refused");
      socket.close(); // もうつなぎ直さない
    } else if (store.get(atoms.snapshot)) {
      store.set(atoms.connection, "reconnecting");
    } else if (++failures >= FIRST_TRIES) {
      // 一度もつながらないまま続けても、待たせるだけ。知らせて、やり直しは利用者に任せる
      store.set(atoms.connection, "unreachable");
      socket.close();
    }
  });

  // スリープから戻った端末は、切れたことに気づかないまま「つながっている」と見せることがある。
  // しばらく裏に回っていたか、ネットワークが戻ったら、つなぎ直して局面を取り直す
  const wake = () => {
    const now = store.get(atoms.connection);
    if (now === "refused" || now === "unreachable") return;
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

  // 画面が出たまま通信だけが切れると、切れた知らせが来ない。返事の来ない操作が残っていたら、つなぎ直す
  const watch = () => {
    const waiting = store.get(atoms.pendingOps).length > 0 || store.get(atoms.adminBusy);
    if (!waiting) {
      clearTimeout(overdue);
      overdue = undefined;
    } else {
      overdue ??= setTimeout(() => {
        overdue = undefined;
        wake();
      }, REPLY_MS);
    }
  };
  const unwatch = [store.sub(atoms.pendingOps, watch), store.sub(atoms.adminBusy, watch)];

  return {
    store,
    close: () => {
      document.removeEventListener("visibilitychange", onVisibility);
      removeEventListener("online", wake);
      for (const stop of unwatch) stop();
      clearTimeout(overdue);
      socket.close();
    },
  };
}
