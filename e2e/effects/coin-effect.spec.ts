/**
 * 結果発表の当たりの演出（PixiJS の canvas）を、本物のブラウザで流す。画面は撮らない。
 * サーバーは偽物（e2e/fake-server.ts）で、締め切った局面のあとに開示の局面を送る（開示を受けたときだけ演出が出る）。
 * 確かめるのは、canvas を作ったか（演出の絵を読み込めたときだけ）と、上の帯の自チームの残高が増えたあとの額で終わるか。
 * 動きを減らす設定では演出を出さないので、このファイルだけ動きを許す（ほかは e2e/playwright.config.ts で減らしている）。
 */
import { formatCoins } from "../../src/components/team";
import { CODE, viewOf } from "../fake-server";
import type { FakeRoom } from "../fake-server";
import { expect, test } from "../fixtures";
import type { ServeRoom } from "../fixtures";
import type { Phone } from "../pages/phone";

test.use({ contextOptions: { reducedMotion: "no-preference" } });

/** 開示で増えたあとの、自チーム（チーム1）の残高。 */
const PAID_COINS = formatCoins(viewOf(3, "revealed").teams[0]!.coins);

/** 締め切った局面を開き、残高が描かれるまで待つ。 */
async function openLocked({ room }: Phone, fakeRoom: ServeRoom): Promise<FakeRoom> {
  const server = await fakeRoom(viewOf(3, "locked"));
  await room.open(CODE);
  await expect(room.myCoins).toBeVisible();
  return server;
}

test("当たりの演出は canvas に描き、早送りすると残高は増えたあとの額で終わる", async ({ phone, fakeRoom }) => {
  // Arrange
  const server = await openLocked(phone, fakeRoom);
  const canvases = await phone.room.countCanvases();

  // Act: 開示を受けて演出が始まったら、画面をタップして早送りする（もう一度で終える）
  await server.push(viewOf(3, "revealed"));
  await expect(phone.room.effectCanvases).toHaveCount(1);
  await phone.room.tapScreen();
  await phone.room.tapScreen();

  // Assert
  await expect(phone.room.myCoins).toHaveText(PAID_COINS);
  // 描き終えた canvas は片付けてある（開発の StrictMode では、作り直した分も数えるので1枚とは限らない）
  await expect(phone.room.effectCanvases).toHaveCount(0);
  expect(await canvases()).toBeGreaterThan(0);
});

test("演出の絵を読み込めなければ canvas を作らず（WebGL の context を残さない）、残高は増えたあとの額で終わる", async ({
  phone,
  fakeRoom,
}) => {
  // Arrange: 斜めから見た金貨の絵だけが届かない
  const asked: string[] = [];
  await phone.page.route(/\/coin-tilt\.webp$/u, async (route) => {
    asked.push(route.request().url());
    await route.abort();
  });
  const server = await openLocked(phone, fakeRoom);
  const canvases = await phone.room.countCanvases();

  // Act
  await server.push(viewOf(3, "revealed"));

  // Assert: 演出は絵を読みに行き、読めなかったので canvas を作らずに終えた
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  await expect(phone.room.myCoins).toHaveText(PAID_COINS);
  expect(await canvases()).toBe(0);
});
