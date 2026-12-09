/**
 * 結果の画面のいちばん下の受け皿（CoinSpill）を、本物のブラウザで流す。画面は撮らない。サーバーは偽物（e2e/fake-server.ts）。
 * 確かめるのは、前の演出（ラウンド結果はコインの雨、最終結果は紙吹雪）のあいだと、受け皿が画面の外にあるあいだは山を隠して待ち、
 * どちらもそろってから注ぎ始め、タップで早送りすると積み終わった山がそのまま残ること。置き方と積む順は test/spill-layout.test.ts で確かめる。
 * 動きを減らす設定では注がないので、このファイルでは動きを許す（e2e/playwright.config.ts は動きを減らし、要るファイルだけが許す）。
 */
import type { Locator } from "@playwright/test";
import { CODE, viewOf } from "../fake-server";
import { expect, test } from "../fixtures";

test.use({ contextOptions: { reducedMotion: "no-preference" } });

/** 受け皿の中で、まだ終わっていない動きの数。 */
const running = async (spill: Locator) =>
  spill.evaluate(
    (element) =>
      element.getAnimations({ subtree: true }).filter((animation) => animation.playState !== "finished").length,
  );

/** 前の演出のあいだは、受け皿の山を隠して待つ（真ん中の、最初に積む柱も）。 */
const expectWaiting = async (spill: Locator) => {
  const pillars = spill.locator(".spill-pillar");
  await expect(spill).toHaveAttribute("data-pour", "waiting");
  await expect(pillars).not.toHaveCount(0);
  await expect(pillars.filter({ visible: true })).toHaveCount(0);
};

/** どの柱も積み終わって見え、動きは残っていない。 */
const expectStacked = async (spill: Locator) => {
  const pillars = spill.locator(".spill-pillar");
  await expect.poll(async () => running(spill)).toBe(0);
  await expect(pillars.first()).toBeVisible();
  await expect(pillars.filter({ visible: false })).toHaveCount(0);
};

test("ラウンド結果: コインの雨が終わってから受け皿に金貨を注ぎ、早送りすると積み終わった山が残る", async ({
  phone,
  fakeRoom,
}) => {
  // Arrange: 締め切った局面を開き、開示を受けてコインの雨が始まるまで待つ
  const server = await fakeRoom(viewOf(3, "locked"));
  await phone.room.open(CODE);
  await expect(phone.room.myCoins).toBeVisible();
  await server.push(viewOf(3, "revealed"));
  await expect(phone.room.effectCanvases).toHaveCount(1);
  const spill = phone.room.coinSpill;

  // Assert: コインの雨のあいだは、受け皿の山を隠して待つ
  await expectWaiting(spill);

  // Act: コインの雨を早送りで終える（2回目のタップで終わる）
  await phone.room.tapScreen();
  await phone.room.tapScreen();

  // Assert: 雨の canvas を片付けてから、受け皿が画面に入ったら注ぎ始める
  await expect(phone.room.effectCanvases).toHaveCount(0);
  await spill.scrollIntoViewIfNeeded();
  await expect(spill).toHaveAttribute("data-pour", "pouring");

  // Act: 注いでいるところを早送りする
  await phone.room.tapScreen();

  // Assert: 積み終わった山が残る
  await expectStacked(spill);
});

test("最終結果: 紙吹雪が終わってから受け皿に金貨を注ぎ、早送りすると積み終わった山が残る", async ({
  phone,
  fakeRoom,
}) => {
  // Arrange: ラウンド結果を開いておき（読み込み直しなので演出は出ない）、最終結果に進んだのを受ける
  const server = await fakeRoom(viewOf(3, "revealed"));
  await phone.room.open(CODE);
  await expect(phone.room.answers).toBeVisible();
  await server.push(viewOf(3, "finished"));
  await expect(phone.room.winnerCoins).toBeVisible();
  await expect(phone.room.effectCanvases).toHaveCount(1);
  const spill = phone.room.coinSpill;

  // Assert: 紙吹雪のあいだは、受け皿の山を隠して待つ
  await expectWaiting(spill);

  // Act: 紙吹雪を早送りで終え、続けて注いでいるところも早送りする
  await phone.room.tapScreen();
  await phone.room.tapScreen();
  await spill.scrollIntoViewIfNeeded();
  await expect(spill).toHaveAttribute("data-pour", "pouring");
  await phone.room.tapScreen();

  // Assert: 積み終わった山が残る
  await expectStacked(spill);
});

test.describe("受け皿が画面の外", () => {
  // いちばん下の受け皿が、最初の画面に入らない低い画面
  test.use({ viewport: { width: 390, height: 420 } });

  test("ラウンド結果: コインの雨が終わっても、受け皿が画面に入るまで注がない", async ({ phone, fakeRoom }) => {
    // Arrange: 開示を受けてコインの雨を降らせ、早送りで終える
    const server = await fakeRoom(viewOf(3, "locked"));
    await phone.room.open(CODE);
    await expect(phone.room.myCoins).toBeVisible();
    await server.push(viewOf(3, "revealed"));
    await expect(phone.room.effectCanvases).toHaveCount(1);
    const spill = phone.room.coinSpill;
    await phone.room.tapScreen();
    await phone.room.tapScreen();
    await expect(phone.room.effectCanvases).toHaveCount(0);

    // Assert: 画面の外にあるあいだは、山を隠して待つ
    await expect(spill).not.toBeInViewport();
    await expectWaiting(spill);

    // Act: 受け皿まで下へ送る
    await spill.scrollIntoViewIfNeeded();

    // Assert
    await expect(spill).toHaveAttribute("data-pour", "pouring");
  });
});
