/**
 * 経路の振る舞い（部屋番号の確かめ、?perf=1、トップからの参加）。画面は撮らない。
 * 参加の流れだけは開発サーバーの本物のルーム（Durable Object）を使い、ほかは e2e/fixtures.ts の偽のサーバーにつなぐ。
 */
import { expect, test } from "@playwright/test";
import { CODE, openRoom, viewOf } from "./fixtures";

test("4桁の数字でない部屋番号は「ルームが見つかりません」を出す", async ({ page }) => {
  // Act
  await page.goto("/room/12ab");

  // Assert
  await expect(page.getByRole("heading", { name: "12ab" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText("ルームが見つかりません");
  await expect(page.getByRole("link", { name: "トップへ戻る" })).toBeVisible();
});

test("?perf=1 のときだけ計測の表示を出し、ほかの値では出さない", async ({ page }) => {
  // Arrange
  await openRoom(page, viewOf(3, "lobby"));
  const overlay = page.getByRole("region", { name: "計測" });

  // 同じページで URL を順に開いて確かめるので、並べて流せない
  /* oxlint-disable no-await-in-loop */
  for (const [query, shown] of [
    ["?perf=1", true],
    ["?perf=0", false],
    ["?perf=abc", false],
    ["", false],
  ] as const) {
    // Act
    await page.goto(`/room/${CODE}${query}`);
    await expect(page.locator(".room-code")).toBeVisible();

    // Assert
    await (shown ? expect(overlay, query).toBeVisible() : expect(overlay, query).toHaveCount(0));
  }
  /* oxlint-enable no-await-in-loop */
});

test("トップで部屋番号を打つと、そのルームを1回だけのぞいておき、参加するで入れる", async ({ page, browser }) => {
  // Arrange: 別の端末でルームを作る
  const host = await browser.newPage();
  await host.goto("/new");
  // 画面が動き出す（hydration）前に押すと何も起きないので、読み込みが落ち着くまで待つ
  await host.waitForLoadState("networkidle");
  await host.getByRole("button", { name: "ルームを作る" }).click();
  await host.waitForURL(/\/room\/\d{4}$/u);
  const code = host.url().slice(-4);
  await host.close();
  const calls: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/_serverFn/")) calls.push(request.url());
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const field = page.getByLabel("部屋番号で参加");

  // Act: 4桁を打ち、1桁消して打ち直し、数字でない文字も打つ
  await field.pressSequentially(code.slice(0, 3));
  const beforeFourth = calls.length;
  await field.pressSequentially(code.slice(3));
  await expect.poll(() => calls.length).toBe(1);
  await field.press("Backspace");
  await field.pressSequentially(`${code.slice(3)}x`);
  await page.getByRole("button", { name: "参加する" }).click();

  // Assert: のぞいたのは4桁がそろったときの1回だけで、参加の画面はそれで出る
  await expect(page).toHaveURL(new RegExp(`/room/${code}$`, "u"));
  await expect(page.getByRole("heading", { name: code })).toBeVisible();
  await expect(page.getByLabel("ニックネーム")).toBeVisible();
  expect(beforeFourth).toBe(0);
  expect(calls).toHaveLength(1);

  // Act: 参加する
  await page.getByLabel("ニックネーム").fill("たろう");
  await page.getByRole("radio").first().check({ force: true });
  await page.getByRole("button", { name: "参加する" }).click();

  // Assert: ロビーに入る
  await expect(page.locator(".room-code")).toContainText(code);
});
