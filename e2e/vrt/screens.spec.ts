/**
 * 見た目の回帰テスト。偽のサーバー（e2e/fake-server.ts）が流す決まった局面を、
 * 幅とチーム数ごとに撮り、e2e/__screenshots__ の基準の画像と比べる。
 */
import { TUTORIAL_STEPS } from "../../src/client/tutorial";
import { CODE, viewOf } from "../fake-server";
import { expect, test } from "../fixtures";
import type { Phone } from "../pages/phone";

const WIDTHS = [360, 390, 430];
const TEAMS = [3, 5];
const HEIGHT = 844;

/** 撮るたびに変わるもの（残り時間）は隠す。 */
const shoot = async ({ page, room }: Phone, name: string) =>
  expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true, mask: [room.timer] });

for (const width of WIDTHS) {
  test.describe(`幅 ${width}px`, () => {
    test.use({ viewport: { width, height: HEIGHT } });

    test("トップ", async ({ phone }) => {
      // Act: 開いて、読み込みが落ち着くまで待つ
      await phone.home.open();

      // Assert: 基準の画像と同じ
      await shoot(phone, `top-${width}`);
    });

    test("遊び方のアニメ: 賭けのコマ", async ({ page, phone }) => {
      // Arrange: 遊び方の「アニメで見る」で開き、賭けのコマ（3コマ目）へ進める
      await phone.home.open();
      await page.getByRole("button", { name: "遊び方" }).click();
      await page.getByRole("button", { name: "アニメで見る" }).click();
      const tutorial = page.getByRole("dialog", { name: "遊び方" });
      await tutorial.getByRole("button", { name: "次へ" }).click();
      await tutorial.getByRole("button", { name: "次へ" }).click();

      // Act: 動きを減らす設定なので、止めて開き、次へで進んでも止まったまま（コマの終わりの形で止まって見える）
      await expect(tutorial.getByText(`3 / ${TUTORIAL_STEPS.length}`, { exact: true })).toBeVisible();
      await expect(tutorial.getByRole("button", { name: "再生" })).toBeVisible();

      // Assert: 基準の画像と同じ
      await shoot(phone, `tutorial-bet-${width}`);
    });

    for (const teams of TEAMS) {
      test(`${teams}チーム: ロビー`, async ({ phone, fakeRoom }) => {
        // Arrange: 偽のサーバーが局面を流す
        await fakeRoom(viewOf(teams, "lobby"));

        // Act: 開いて、描き終わるまで待つ
        await phone.room.open(CODE);
        await expect(phone.room.lobbyTeams).toBeVisible();

        // Assert: 基準の画像と同じ
        await shoot(phone, `lobby-${teams}teams-${width}`);
      });

      test(`${teams}チーム: 賭けの最中の盤面`, async ({ phone, fakeRoom }) => {
        // Arrange: 偽のサーバーが局面を流す
        await fakeRoom(viewOf(teams, "betting"));

        // Act: 開いて、描き終わるまで待つ
        await phone.room.open(CODE);
        await expect(phone.room.timer).toBeVisible();

        // Assert: 基準の画像と同じ
        await shoot(phone, `board-${teams}teams-${width}`);
      });

      test(`${teams}チーム: ラウンド結果`, async ({ phone, fakeRoom }) => {
        // Arrange: 偽のサーバーが局面を流す
        await fakeRoom(viewOf(teams, "revealed"));

        // Act: 開いて、描き終わるまで待つ
        await phone.room.open(CODE);
        await expect(phone.room.answers).toBeVisible();

        // Assert: 基準の画像と同じ
        await shoot(phone, `result-${teams}teams-${width}`);
      });

      test(`${teams}チーム: 最終結果`, async ({ phone, fakeRoom }) => {
        // Arrange: 偽のサーバーが局面を流す
        await fakeRoom(viewOf(teams, "finished"));

        // Act: 開いて、描き終わるまで待つ
        await phone.room.open(CODE);
        await expect(phone.room.winnerCoins).toBeVisible();

        // Assert: 基準の画像と同じ
        await shoot(phone, `final-${teams}teams-${width}`);
      });
    }
  });
}
