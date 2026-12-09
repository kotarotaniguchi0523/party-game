/**
 * トップ（src/routes/index.tsx）で、画面が動き出す（hydration）前に部屋番号を打ったプレイヤー。
 * 事前生成した HTML の入力欄には動き出す前から打てる。打った文字は React が欄に残すので、動き出したら
 * 打ったのと同じに扱い、参加するを押せるようにする（前は番号が見えたまま、参加するが押せなかった）。
 * 動き出す時をテストで決めるため、クライアントの入り口（開発サーバーのモジュール）を、打ち終えるまで返さない。
 */
import { expect, test } from "../fixtures";

/** 開発サーバーが返す、クライアントの入り口のモジュール。これが読めるまで画面は動き出さない。 */
const CLIENT_ENTRY = "**/@id/virtual:tanstack-start-dev-client-entry*";

test("動き出す前に部屋番号を打っても、動き出したら参加するが押せる", async ({ page, phone }) => {
  // Arrange: クライアントの入り口を止めたまま開く
  const typed = Promise.withResolvers<null>();
  await page.route(CLIENT_ENTRY, async (route) => {
    await typed.promise;
    await route.continue();
  });
  // 入り口の名前が変わって止められなかったら、ここで待ち切れずに落ちる（動き出してから打つことになり、確かめにならない）
  const held = page.waitForRequest(CLIENT_ENTRY, { timeout: 10_000 });
  await page.goto("/", { waitUntil: "commit" });
  await held;

  // Act: 動き出す前に打ち、それから入り口を返す
  await phone.home.type("1234");
  typed.resolve(null);

  // Assert
  await expect(phone.home.join).toBeEnabled();
  await expect(phone.home.roomCode).toHaveValue("1234");
});
