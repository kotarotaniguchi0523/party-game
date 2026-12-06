/**
 * 経路の振る舞い（部屋番号の確かめ、?perf=1、トップからの参加）。画面は撮らない。
 * 参加の流れだけは開発サーバーの本物のルーム（Durable Object）を使い、ほかは e2e/fixtures.ts の偽のサーバーにつなぐ。
 */
import { expect, test } from "@playwright/test";
import type { Browser } from "@playwright/test";
import { CODE, openRoom, viewOf } from "./fixtures";

test("4桁の数字でない部屋番号は「ルームが見つかりません」を出す", async ({ page }) => {
  // Act
  await page.goto("/room/12ab");

  // Assert
  await expect(page.getByRole("heading", { name: "12ab" })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText("ルームが見つかりません");
  await expect(page.getByRole("link", { name: "トップへ戻る" })).toBeVisible();
});

for (const [query, shown] of [
  ["?perf=1", true],
  ["?perf=0", false],
  ["?perf=abc", false],
  ["", false],
] as const) {
  test(`?perf=1 のときだけ計測の表示を出し、ほかの値では出さない: 「${query}」`, async ({ page }) => {
    // Arrange
    await openRoom(page, viewOf(3, "lobby"));
    const overlay = page.getByRole("region", { name: "計測" });

    // Act
    await page.goto(`/room/${CODE}${query}`);
    await expect(page.getByRole("heading", { name: CODE })).toBeVisible();

    // Assert
    await (shown ? expect(overlay).toBeVisible() : expect(overlay).toHaveCount(0));
  });
}

/** 別の端末で、開発サーバーの本物のルーム（Durable Object）を作り、部屋番号を返す。 */
async function createRoom(browser: Browser) {
  const host = await browser.newPage();
  await host.goto("/new");
  // 画面が動き出す（hydration）前に押すと何も起きないので、読み込みが落ち着くまで待つ
  await host.waitForLoadState("networkidle");
  await host.getByRole("button", { name: "ルームを作る" }).click();
  await host.waitForURL(/\/room\/\d{4}$/u);
  const code = host.url().slice(-4);
  await host.close();
  return code;
}

test("トップで部屋番号を打つと、4桁がそろったときに1回だけルームをのぞき、参加するでその参加の画面に入る", async ({
  page,
  browser,
}) => {
  // Arrange
  const code = await createRoom(browser);
  const calls: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/_serverFn/")) calls.push(`${request.url()} ${request.postData() ?? ""}`);
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  const field = page.getByLabel("部屋番号で参加");

  // Act: 4桁を打ち（のぞき終わるまで待つ）、1桁消して打ち直し、数字でない文字も打って、参加するを押す
  await field.pressSequentially(code);
  await expect.poll(() => calls.length).toBe(1);
  await field.press("Backspace");
  await field.pressSequentially(`${code.slice(3)}x`);
  await page.getByRole("button", { name: "参加する" }).click();

  // Assert: のぞいたのは4桁がそろったときの1回だけで、参加の画面はそれで出る
  await expect(page).toHaveURL(new RegExp(`/room/${code}$`, "u"));
  await expect(page.getByRole("heading", { name: code })).toBeVisible();
  await expect(page.getByLabel("ニックネーム")).toBeVisible();
  expect(calls).toEqual([expect.stringContaining(code)]);
});

test("ルームの参加の画面でニックネームとチームを選んで参加すると、ロビーに入る", async ({ page, browser }) => {
  // Arrange
  const code = await createRoom(browser);
  await page.goto(`/room/${code}`);
  await page.waitForLoadState("networkidle");

  // Act
  await page.getByLabel("ニックネーム").fill("たろう");
  await page.getByRole("radio").first().check({ force: true });
  await page.getByRole("button", { name: "参加する" }).click();

  // Assert: ロビーのチームの一覧に、自分の名前が載る
  await expect(page.getByRole("region", { name: "チーム" })).toContainText("たろう");
  await expect(page.getByRole("heading", { name: "いまの設定" })).toBeVisible();
});
