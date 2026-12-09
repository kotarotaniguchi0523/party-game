/**
 * 事前生成したページ（トップ src/routes/index.tsx とゲーム設定 src/routes/new.tsx）で、画面が動き出す（hydration）前に
 * 触ったプレイヤー。事前生成した HTML の入力欄と札には動き出す前から打てて押せる。打った文字と押した札の印はブラウザに残るので、
 * 動き出したら打った・押したのと同じに扱う（前は番号が見えたまま参加するが押せず、押した札は塗られないままだった）。
 * 動き出す時をテストで決めるため、クライアントの入り口（開発サーバーのモジュール）を、触り終えるまで返さない。
 */
import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";

/** 開発サーバーが返す、クライアントの入り口のモジュール。これが読めるまで画面は動き出さない。 */
const CLIENT_ENTRY = "**/@id/virtual:tanstack-start-dev-client-entry*";

/** クライアントの入り口を止めたまま `path` を開く。返した関数を呼ぶと入り口を返し、画面が動き出す。 */
async function openHeld(page: Page, path: string): Promise<() => void> {
  const done = Promise.withResolvers<null>();
  await page.route(CLIENT_ENTRY, async (route) => {
    await done.promise;
    await route.continue();
  });
  // 入り口の名前が変わって止められなかったら、ここで待ち切れずに落ちる（動き出してから触ることになり、確かめにならない）
  const held = page.waitForRequest(CLIENT_ENTRY, { timeout: 10_000 });
  await page.goto(path, { waitUntil: "commit" });
  await held;
  return () => done.resolve(null);
}

test("動き出す前に部屋番号を打っても、動き出したら参加するが押せる", async ({ page, phone }) => {
  // Arrange: クライアントの入り口を止めたまま開く
  const release = await openHeld(page, "/");

  // Act: 動き出す前に打ち、それから入り口を返す
  await phone.home.type("1234");
  release();

  // Assert
  await expect(phone.home.join).toBeEnabled();
  await expect(phone.home.roomCode).toHaveValue("1234");
});

test("動き出す前に設定の札を押しても、動き出したら押した札が選ばれている", async ({ page, phone }) => {
  // Arrange: クライアントの入り口を止めたまま開く
  const release = await openHeld(page, "/new");
  const chosen = { label: "曲数", option: "15曲" } as const;

  // Act: 動き出す前に押し（ブラウザが札に印を付ける）、それから入り口を返す
  await phone.newRoom.choose(chosen);
  await expect(page.getByRole("radio", { name: chosen.option })).toBeChecked();
  release();

  // Assert: 押した札が塗られ、初めの札（10曲）は塗られない
  await expect(phone.newRoom.segment(chosen)).toHaveAttribute("data-selected", "true");
  await expect(phone.newRoom.segment({ label: "曲数", option: "10曲" })).not.toHaveAttribute("data-selected");
});
