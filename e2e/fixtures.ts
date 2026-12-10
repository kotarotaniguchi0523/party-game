/**
 * e2e のテストが使う `test`。Playwright の `page` に加えて、次を渡す。
 * - `phone`: テストの `page` を1台の端末として、その画面（e2e/pages）をまとめたもの
 * - `fakeRoom(view)`: `page` のルームの WebSocket を偽のサーバー（e2e/fake-server.ts）につなぎ、局面を流す
 * - `party`: 開発サーバーの本物のルームに、別々の端末でつなぐ（e2e/party.ts）。端末はテストの終わりに閉じる
 * - `tutorialSeen`: 遊び方のアニメを見た印を、`page` の端末に先に置く（既定はオン。トップで自動で開かない）。
 *   初めての訪問を確かめるテストだけ `test.use({ tutorialSeen: false })` で外す
 */
import { readFile } from "node:fs/promises";
import { test as base } from "@playwright/test";
import type { Browser, TestInfo } from "@playwright/test";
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

/** 一時: 成果物を落とせない環境のため、落ちたテストの画像と画面の写しをログに出す（取り込んだら消す）。 */
async function dumpOnFailure(browser: Browser, testInfo: TestInfo): Promise<void> {
  if (testInfo.status === testInfo.expectedStatus) return;
  const images = testInfo.attachments.filter((each) => each.path?.endsWith("-actual.png"));
  const files = await Promise.all(images.map(async (each) => readFile(each.path!)));
  console.log(
    files.map((file, index) => `=== FILE ${images[index]!.name}\n${file.toString("base64")}\n=== END`).join("\n"),
  );
  const pages = browser.contexts().flatMap((context) => context.pages());
  const snapshots = await Promise.all(pages.map(async (page) => page.locator("body").ariaSnapshot()));
  console.log(snapshots.map((snapshot, index) => `=== ARIA ${pages[index]!.url()}\n${snapshot}\n=== END`).join("\n"));
}

export const test = base.extend<Fixtures & Options>({
  tutorialSeen: [true, { option: true }],
  context: async ({ context, tutorialSeen }, provide) => {
    if (tutorialSeen) await markTutorialSeen(context);
    await provide(context);
  },
  phone: async ({ page, browser }, provide, testInfo) => {
    await provide(new Phone(page));
    await dumpOnFailure(browser, testInfo);
  },
  fakeRoom: async ({ page }, provide) => {
    await provide(async (view) => serveRoom(page, view));
  },
  party: async ({ browser }, provide, testInfo) => {
    const party = new Party(browser);
    await provide(party);
    await dumpOnFailure(browser, testInfo);
    await party.close();
  },
});

export { expect } from "@playwright/test";
