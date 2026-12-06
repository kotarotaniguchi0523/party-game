/**
 * 結果発表の当たりの演出（PixiJS の canvas）を、本物のブラウザで流す。画面は撮らない。
 * サーバーは e2e/fixtures.ts の偽物で、締め切った局面のあとに開示の局面を送る（開示を受けたときだけ演出が出る）。
 * 確かめるのは、canvas を作ったか（演出の絵を読み込めたときだけ）と、上の帯の自チームの残高が増えたあとの額で終わるか。
 */
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { formatCoins } from "../src/components/team";
import { openRoom, viewOf } from "./fixtures";

// 動きを減らす設定では演出を出さないので、このファイルだけ動きを許す
test.use({ contextOptions: { reducedMotion: "no-preference" } });

/** 開示で増えたあとの、自チーム（チーム1）の残高。 */
const PAID_COINS = formatCoins(viewOf(3, "revealed").teams[0]!.coins);

/** 演出の層に canvas が一度でも置かれたかを、ページの中で数え始める（置いてすぐ片付けても数える）。 */
async function countCanvases(page: Page) {
  await page.evaluate(() => {
    const root = document.documentElement;
    root.dataset.canvases = "0";
    new MutationObserver((records) => {
      const added = records.flatMap((record) => [...record.addedNodes]).filter((node) => node.nodeName === "CANVAS");
      root.dataset.canvases = String(Number(root.dataset.canvases) + added.length);
    }).observe(document.body, { childList: true, subtree: true });
  });
  return async () => page.evaluate(() => Number(document.documentElement.dataset.canvases));
}

/** 締め切った局面を開き、残高が描かれるまで待つ。 */
async function lockedRoom(page: Page) {
  const room = await openRoom(page, viewOf(3, "locked"));
  await expect(page.locator(".standing[data-mine] .standing-coins")).toBeVisible();
  return room;
}

test("当たりの演出は canvas に描き、早送りすると残高は増えたあとの額で終わる", async ({ page }) => {
  // Arrange
  const room = await lockedRoom(page);
  const canvases = await countCanvases(page);

  // Act: 開示を受けて演出が始まったら、画面をタップして早送りする（もう一度で終える）
  await room.push(viewOf(3, "revealed"));
  await expect(page.locator(".coin-layer canvas")).toHaveCount(1);
  await page.mouse.click(10, 400);
  await page.mouse.click(10, 400);

  // Assert
  await expect(page.locator(".standing[data-mine] .standing-coins")).toHaveText(PAID_COINS);
  // 描き終えた canvas は片付けてある（開発の StrictMode では、作り直した分も数えるので1枚とは限らない）
  await expect(page.locator(".coin-layer canvas")).toHaveCount(0);
  expect(await canvases()).toBeGreaterThan(0);
});

test("演出の絵を読み込めなければ canvas を作らず（WebGL の context を残さない）、残高は増えたあとの額で終わる", async ({
  page,
}) => {
  // Arrange: 斜めから見た金貨の絵だけが届かない
  const asked: string[] = [];
  await page.route(/\/coin-tilt\.webp$/u, async (route) => {
    asked.push(route.request().url());
    await route.abort();
  });
  const room = await lockedRoom(page);
  const canvases = await countCanvases(page);

  // Act
  await room.push(viewOf(3, "revealed"));

  // Assert: 演出は絵を読みに行き、読めなかったので canvas を作らずに終えた
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  await expect(page.locator(".standing[data-mine] .standing-coins")).toHaveText(PAID_COINS);
  expect(await canvases()).toBe(0);
});
