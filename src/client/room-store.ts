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

let current: { token: string; store: Store } | undefined;

/** 参加証ごとに1つの store。描き直しで空の store に替わってつなぎ直さないよう、React の外に持つ。 */
export function roomStoreFor({ memberId, token }: Pick<Pass, "memberId" | "token">): Store {
  if (current?.token !== token) current = { token, store: createRoomStore(memberId) };
  return current.store;
}
