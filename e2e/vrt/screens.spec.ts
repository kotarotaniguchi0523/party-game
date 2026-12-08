/**
 * 見た目の回帰テスト。偽のサーバー（e2e/fake-server.ts）が流す決まった局面を、
 * 幅とチーム数ごとに撮り、e2e/__screenshots__ の基準の画像と比べる。
 */
import { existsSync, readFileSync } from "node:fs";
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

// 一時的なもの（PR #5 の基準の画像を入れ直したら消す）。CI の成果物を落とせない環境から基準の画像を取り込むため、
// 基準と違った、または基準がなかった画面の今回の画像を、base64 にして CI のログに出す
test.afterEach(() => {
  const testInfo = test.info();
  if (testInfo.status === testInfo.expectedStatus) return;
  // 基準と違ったときも、基準がなかったときも、今回の画像は `<名前>-actual.png` で添えられる
  const shots = testInfo.attachments.filter(
    ({ name, path }) => name.endsWith("-actual.png") && path !== undefined && existsSync(path),
  );
  for (const { name, path } of shots) {
    const data = readFileSync(path!).toString("base64");
    process.stdout.write(`\n=====BEGIN ${name.replace("-actual.png", ".png")}\n`);
    for (let at = 0; at < data.length; at += 1000) process.stdout.write(`${data.slice(at, at + 1000)}\n`);
    process.stdout.write("=====END\n");
  }
});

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

      // Act: 時間で次のコマへ進まないよう止める（動きを減らす設定なので、コマの終わりの形で止まって見える）
      await tutorial.getByRole("button", { name: "一時停止" }).click();
      await expect(tutorial.getByText(`3 / ${TUTORIAL_STEPS.length}`)).toBeVisible();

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
