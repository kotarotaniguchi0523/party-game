/**
 * e2e のテストが使う `test`。Playwright の `page` に加えて、次を渡す。
 * - `phone`: テストの `page` を1台の端末として、その画面（e2e/pages）をまとめたもの
 * - `fakeRoom(view)`: `page` のルームの WebSocket を偽のサーバー（e2e/fake-server.ts）につなぎ、局面を流す
 * - `party`: 開発サーバーの本物のルームに、別々の端末でつなぐ（e2e/party.ts）。端末はテストの終わりに閉じる
 * - `tutorialSeen`: 遊び方のアニメを見た印を、`page` の端末に先に置く（既定はオン。トップで自動で開かない）。
 *   初めての訪問を確かめるテストだけ `test.use({ tutorialSeen: false })` で外す
 */
import { test as base } from "@playwright/test";
import type { RoomView } from "../src/shared/protocol";
import { serveRoom } from "./fake-server";
import type { FakeRoom } from "./fake-server";
import { Phone } from "./pages/phone";
import { Party } from "./party";
import { markTutorialSeen } from "./tutorial-seen";

/** 偽のサーバーにつなぎ、局面を流し始める。 */
type ServeRoom = (view: RoomView) => Promise<FakeRoom>;

// Playwright の fixture は、用意したものを2つ目の引数の関数に渡す（名前を use にすると React の use と取り違えられるので provide と呼ぶ）
type Fixtures = {
  phone: Phone;
  fakeRoom: ServeRoom;
  party: Party;
};

type Options = { tutorialSeen: boolean };

export const test = base.extend<Fixtures & Options>({
  tutorialSeen: [true, { option: true }],
  context: async ({ context, tutorialSeen }, provide) => {
    if (tutorialSeen) await markTutorialSeen(context);
    await provide(context);
  },
  phone: async ({ page }, provide) => {
    await provide(new Phone(page));
  },
  fakeRoom: async ({ page }, provide) => {
    await provide(async (view) => serveRoom(page, view));
  },
  party: async ({ browser }, provide) => {
    const party = new Party(browser);
    await provide(party);
    await party.close();
  },
});

export { expect } from "@playwright/test";
