/**
 * 画面で起きたエラーの知らせ（src/client/report.ts、reporter.ts、src/client.tsx）。本物のブラウザで、例外と受け手のない
 * Promise の失敗を起こし、`/reports` へ送る本文を確かめる（送り先は page.route で受け、サーバーへは流さない）。
 */
import type { Page } from "@playwright/test";
import { REPORTS_PATH } from "../../src/shared/report";
import type { ClientReport } from "../../src/shared/report";
import { expect, test } from "../fixtures";

/** `/reports` へ送られた本文を、届いた順に覚える（受けたら 204 を返す）。 */
async function catchReports(page: Page): Promise<ClientReport[][]> {
  const posts: ClientReport[][] = [];
  await page.route(`**${REPORTS_PATH}`, async (route) => {
    posts.push((JSON.parse(route.request().postData() ?? "{}") as { reports: ClientReport[] }).reports);
    await route.fulfill({ status: 204 });
  });
  return posts;
}

/** 画面の中で、受け手のない例外を投げる（タイマーから投げるので、window の error になる）。 */
async function throwUncaught(page: Page, message: string): Promise<void> {
  await page.evaluate((text) => {
    setTimeout(() => {
      throw new Error(text);
    }, 0);
  }, message);
}

test("例外と受け手のない Promise の失敗を、ビルドの ID を添えて 1 回で送り、同じ例外は 2 回目からは送らない", async ({
  page,
  phone,
}) => {
  // Arrange
  const posts = await catchReports(page);
  await phone.home.open();

  // Act: 同じ例外を 2 回と、受け手のない Promise の失敗を 1 回起こす（ためておく時間のうちに起きるので、1 回で送る）
  await throwUncaught(page, "e2e boom");
  await throwUncaught(page, "e2e boom");
  await page.evaluate(() => {
    void Promise.reject(new Error("e2e rejected"));
  });
  await expect.poll(() => posts.length).toBe(1);
  // 送ったあとに同じ例外を起こしてから、別の例外を起こす。別の例外の本文に、同じ例外が入っていなければ送っていない
  await throwUncaught(page, "e2e boom");
  await throwUncaught(page, "e2e marker");
  await expect.poll(() => posts.length).toBe(2);

  // Assert
  const [first, second] = posts;
  expect(first).toEqual([
    expect.objectContaining({ kind: "error", message: "e2e boom", path: "/", count: 2 }),
    expect.objectContaining({ kind: "unhandledrejection", message: "e2e rejected", path: "/" }),
  ]);
  expect(first![1]!.count).toBeUndefined();
  expect(second!.map(({ message }) => message)).toEqual(["e2e marker"]);
  for (const report of posts.flat()) expect(report.build).toMatch(/^[\w.-]{1,12}$/u);
});
