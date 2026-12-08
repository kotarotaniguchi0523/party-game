/**
 * 結果発表の当たりの演出（PixiJS の canvas）を、本物のブラウザ（本物の WebGL）で流す。画面は撮らない。
 * サーバーは偽物（e2e/fake-server.ts）で、締め切った局面のあとに開示の局面を送る（開示を受けたときだけ演出が出る）。
 * 確かめるのは、canvas を作ったかと、上の帯の自チームの残高が増えたあとの額で終わるか。
 * 演出の進み方（読み込めないとき、早送り、片付け）は test/effects.test.ts、コインの動きは test/coin-shower.test.ts で確かめる。
 * 動きを減らす設定では演出を出さないので、このファイルでは動きを許す（e2e/playwright.config.ts は動きを減らし、要るファイルだけが許す）。
 */
import { formatCoins } from "../../src/components/team";
import { CODE, viewOf } from "../fake-server";
import { expect, test } from "../fixtures";

test.use({ contextOptions: { reducedMotion: "no-preference" } });

test("当たりの演出は canvas に描き、早送りすると残高は増えたあとの額で終わる", async ({ phone, fakeRoom }) => {
  // Arrange: 締め切った局面を開き、残高が描かれるまで待つ
  const server = await fakeRoom(viewOf(3, "locked"));
  await phone.room.open(CODE);
  await expect(phone.room.myCoins).toBeVisible();
  const canvases = await phone.room.countCanvases();

  // Act: 開示を受けて演出が始まったら、画面をタップして早送りする（もう一度で終える）
  await server.push(viewOf(3, "revealed"));
  await expect(phone.room.effectCanvases).toHaveCount(1);
  await phone.room.tapScreen();
  await phone.room.tapScreen();

  // Assert: 自チーム（チーム1）の残高は、開示で増えたあとの額
  await expect(phone.room.myCoins).toHaveText(formatCoins(viewOf(3, "revealed").teams[0]!.coins));
  // 描き終えた canvas は片付けてある（開発の StrictMode では、作り直した分も数えるので1枚とは限らない）
  await expect(phone.room.effectCanvases).toHaveCount(0);
  expect(await canvases()).toBeGreaterThan(0);
});
