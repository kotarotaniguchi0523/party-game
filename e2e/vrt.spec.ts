import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { openRoom, viewOf } from "./fixtures";

const WIDTHS = [360, 390, 430];
const TEAMS = [3, 8];
const HEIGHT = 844;

/** 撮るたびに変わるもの（残り時間）は隠す。 */
const shoot = async (page: Page, name: string) =>
  expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true, mask: [page.locator(".timer")] });

for (const width of WIDTHS) {
  test.describe(`幅 ${width}px`, () => {
    test.use({ viewport: { width, height: HEIGHT } });

    test("トップ", async ({ page }) => {
      // Act: 開いて、読み込みが落ち着くまで待つ
      await page.goto("/");
      await page.waitForLoadState("networkidle");

      // Assert: 基準の画像と同じ
      await shoot(page, `top-${width}`);
    });

    for (const teams of TEAMS) {
      test(`${teams}チーム: ロビー`, async ({ page }) => {
        // Arrange: 偽のサーバーが局面を流す
        const view = viewOf(teams, "lobby");

        // Act: 開いて、描き終わるまで待つ
        await openRoom(page, view);
        await expect(page.locator(".room-code")).toBeVisible();

        // Assert: 基準の画像と同じ
        await shoot(page, `lobby-${teams}teams-${width}`);
      });

      test(`${teams}チーム: 賭けの最中の盤面`, async ({ page }) => {
        // Arrange: 偽のサーバーが局面を流す
        const view = viewOf(teams, "betting");

        // Act: 開いて、描き終わるまで待つ
        await openRoom(page, view);
        await expect(page.locator(".timer")).toBeVisible();

        // Assert: 基準の画像と同じ
        await shoot(page, `board-${teams}teams-${width}`);
      });

      test(`${teams}チーム: ラウンド結果`, async ({ page }) => {
        // Arrange: 偽のサーバーが局面を流す
        const view = viewOf(teams, "revealed");

        // Act: 開いて、描き終わるまで待つ
        await openRoom(page, view);
        await expect(page.locator(".result-head")).toBeVisible();

        // Assert: 基準の画像と同じ
        await shoot(page, `result-${teams}teams-${width}`);
      });

      test(`${teams}チーム: 最終結果`, async ({ page }) => {
        // Arrange: 偽のサーバーが局面を流す
        const view = viewOf(teams, "finished");

        // Act: 開いて、描き終わるまで待つ
        await openRoom(page, view);
        await expect(page.locator(".winner")).toBeVisible();

        // Assert: 基準の画像と同じ
        await shoot(page, `final-${teams}teams-${width}`);
      });
    }
  });
}
