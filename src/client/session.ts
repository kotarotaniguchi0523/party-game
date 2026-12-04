import { createStore } from "jotai/vanilla";
import { PartySocket } from "partysocket";
import { dataVersion, datasets } from "virtual:datasets";
import { CLOSE_REFUSED, type ClientMessage, type Pass, type ServerMessage } from "../shared/protocol";
import * as atoms from "./atoms";

/**
 * 参加証でルームにつなぎ、そのルーム用の store を作る。届いたメッセージを store に入れ、
 * つながりの状態（設計の 6.3）を合わせるだけで、ほかの判断は atoms にある。
 */
export function openRoom(pass: Pass) {
  const store = createStore();
  store.set(atoms.data, { version: dataVersion, datasets });
  store.set(atoms.myId, pass.memberId);

  const socket = new PartySocket({
    host: location.host,
    party: "room",
    room: pass.code,
    query: { memberId: pass.memberId, token: pass.token },
    // 切れている間の操作はためない。つなぎ直したら、届いた局面に合わせる
    maxEnqueuedMessages: 0,
  });
  store.set(atoms.outbox, { post: (message: ClientMessage) => socket.send(JSON.stringify(message)) });

  socket.addEventListener("open", () => store.set(atoms.connection, "syncing"));
  socket.addEventListener("message", (event) =>
    store.set(atoms.receive, JSON.parse(String(event.data)) as ServerMessage),
  );
  socket.addEventListener("close", (event) => {
    if (store.get(atoms.connection) === "refused") return;
    if (event.code === CLOSE_REFUSED) {
      store.set(atoms.connection, "refused");
      socket.close(); // もうつなぎ直さない
    } else if (store.get(atoms.snapshot)) {
      store.set(atoms.connection, "reconnecting");
    }
  });

  return { store, close: () => socket.close() };
}
