/**
 * どの store にどの atom を置くか。
 *
 * - `deviceStore`: 端末の設定とトップの状態（device-atoms.ts、tutorial-atoms.ts）。ページを移っても同じものを読む。
 * - `createRoomStore`: ルームの状態（atoms.ts）。参加証ごとに作り、ルームを出たら捨てる。
 * - `RoomStore`、`FreshStore`: React の画面に store を配る。ルームの画面と、開くたびに頭から始める遊び方のアニメが使う。
 */
import { createElement } from "react";
import type { JSX, ReactNode } from "react";
import { Provider } from "jotai/react";
import { createStore, getDefaultStore } from "jotai/vanilla";
import * as atoms from "./atoms";

/** Jotai の store。 */
export type Store = ReturnType<typeof createStore>;

/** 端末の設定とトップの状態を置く store（Jotai の既定の store）。React の外（演出、経路の移動）からも読む。 */
export const deviceStore: Store = getDefaultStore();

/** メンバー `memberId` のルーム1つ分の store を作る。 */
export function createRoomStore(memberId: string): Store {
  const store = createStore();
  store.set(atoms.myId, memberId);
  return store;
}

/** ルームの store を画面に配る。 */
export function RoomStore({ store, children }: { store: Store; children: ReactNode }): JSX.Element {
  return createElement(Provider, { store }, children);
}

/** 描き始めるたびに新しい store を作って配る（遊び方のアニメを開くたびに頭から始める）。 */
export function FreshStore({ children }: { children: ReactNode }): JSX.Element {
  return createElement(Provider, null, children);
}
