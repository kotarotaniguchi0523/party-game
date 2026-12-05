import { expect, test, type Page } from "@playwright/test";
import { openRoom, viewOf } from "./fixtures";

const WIDTHS = [360, 390, 430];
const TEAMS = [3, 8];
const HEIGHT = 844;

/** 撮るたびに変わるもの（残り時間）は隠す。 */
const shoot = (page: Page, name: string) =>
  expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true, mask: [page.locator(".timer")] });

for (const width of WIDTHS) {
  test.describe(`幅 ${width}px`, () => {
    test.use({ viewport: { width, height: HEIGHT } });

    test("トップ", async ({ page }) => {
      await page.goto("/");
      await page.waitForLoadState("networkidle");
      await shoot(page, `top-${width}`);
    });

    for (const teams of TEAMS) {
      test(`${teams}チーム: ロビー`, async ({ page }) => {
        await openRoom(page, viewOf(teams, "lobby"));
        await expect(page.locator(".room-code")).toBeVisible();
        await shoot(page, `lobby-${teams}teams-${width}`);
      });

      test(`${teams}チーム: 賭けの最中の盤面`, async ({ page }) => {
        await openRoom(page, viewOf(teams, "betting"));
        await expect(page.locator(".timer")).toBeVisible();
        await shoot(page, `board-${teams}teams-${width}`);
      });

      test(`${teams}チーム: ラウンド結果`, async ({ page }) => {
        await openRoom(page, viewOf(teams, "revealed"));
        await expect(page.locator(".result-head")).toBeVisible();
        await shoot(page, `result-${teams}teams-${width}`);
      });

      test(`${teams}チーム: 最終結果`, async ({ page }) => {
        await openRoom(page, viewOf(teams, "finished"));
        await expect(page.locator(".winner")).toBeVisible();
        await shoot(page, `final-${teams}teams-${width}`);
      });
    }
  });
}
