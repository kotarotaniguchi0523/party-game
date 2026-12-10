import * as atoms from "./atoms";
import { newStore } from "./store";
import type { Store } from "./store";
import type { Pass } from "../shared/protocol";

export { RoomStore } from "./store";

export function createRoomStore(memberId: string): Store {
  const store = newStore();
  store.set(atoms.myId, memberId);
  return store;
}

let current: { token: string; store: Store; released: boolean } | undefined;

/** 参加証ごとに1つの store。描き直しで空の store に替わってつなぎ直さないよう、React の外に持つ。画面を離れたあと（release）は作り直す。 */
export function roomStoreFor({ memberId, token }: Pick<Pass, "memberId" | "token">): Store {
  if (current?.token !== token || current.released) {
    current = { token, store: createRoomStore(memberId), released: false };
  }
  return current.store;
}

/** `store` でつなぎ始めた。 */
export function retainRoomStore(store: Store): void {
  if (current?.store === store) current.released = false;
}

/** `store` の画面を離れた。同じ参加証で戻っても、前の局面を見せずに新しい store から始める。 */
export function releaseRoomStore(store: Store): void {
  if (current?.store === store) current.released = true;
}
