/**
 * 遊び方のアニメ（src/components/Tutorial.tsx）。トップを初めて開いた端末で自動で出て、時間で次のコマへ進み、
 * スキップや最後の「はじめる」で閉じると、その端末ではもう出ない。トップの遊び方の「アニメで見る」で開き直せる。
 * コマの進み方と止め方の細かいところは Vitest（test/tutorial.test.ts）で確かめるので、ここで見るのは画面の操作と、
 * 端末に置いた印（localStorage）が読み込み直しのあとも効くこと。
 * 端末は「動きを減らす」設定（e2e/playwright.config.ts）なので、作り物の画面はコマの終わりの形で止まって見え、アニメは止めて
 * 開く（時間では進まない）。時間で進むところは「動きを減らさない」端末で見る。時間はページの時計（page.clock）で進め、
 * コマの長さだけ実際に待たない。
 */
import { TUTORIAL_SEEN_KEY, TUTORIAL_STEPS } from "../../src/client/tutorial";
import { expect, test } from "../fixtures";
import { tutorialOf } from "../pages/tutorial";

const STEPS = TUTORIAL_STEPS.length;
/** 最初のコマの長さ。 */
const FIRST_MS = TUTORIAL_STEPS[0]!.ms;

test.describe("初めての訪問", () => {
  test.use({ tutorialSeen: false });

  test("動きを減らす端末では、止めて開き、時間が経っても、次へで進んでも止まったまま", async ({ page, phone }) => {
    // Arrange
    await page.clock.install();
    await phone.home.open();
    const tutorial = tutorialOf(page);
    await expect(tutorial.count).toHaveText(`1 / ${STEPS}`);
    await expect(tutorial.resume).toBeVisible();

    // Act
    await page.clock.runFor(FIRST_MS * 2);
    const stayed = await tutorial.count.textContent();
    await tutorial.next.click();
    await page.clock.runFor(FIRST_MS * 2);

    // Assert
    expect(stayed).toBe(`1 / ${STEPS}`);
    await expect(tutorial.count).toHaveText(`2 / ${STEPS}`);
    await expect(tutorial.resume).toBeVisible();
  });

  test("開いたコマはダイアログの説明で読み上げ、次へ・戻るで移ったコマは読み上げる場所に入れる", async ({
    page,
    phone,
  }) => {
    // Arrange
    await phone.home.open();
    const tutorial = tutorialOf(page);
    await expect(tutorial.count).toHaveText(`1 / ${STEPS}`);
    await expect(tutorial.dialog).toHaveAccessibleDescription(new RegExp(`^1 / ${STEPS}`, "u"));
    await expect(tutorial.spoken).toHaveText("");

    // Act
    await tutorial.next.click();
    await expect(tutorial.spoken).toHaveText(new RegExp(`^2 / ${STEPS}。`, "u"));
    await tutorial.back.click();

    // Assert
    await expect(tutorial.spoken).toHaveText(new RegExp(`^1 / ${STEPS}。`, "u"));
  });

  test("スキップで閉じると、読み込み直してももう出ない", async ({ page, phone }) => {
    // Arrange
    await phone.home.open();
    const tutorial = tutorialOf(page);
    await tutorial.dialog.waitFor();

    // Act
    await tutorial.skip.click();
    await expect(tutorial.dialog).toBeHidden();
    const seen = await page.evaluate((key) => localStorage.getItem(key), TUTORIAL_SEEN_KEY);
    await page.reload();
    await page.waitForLoadState("networkidle");

    // Assert（出ないのは、画面が読み終える前に見たからではなく、印が残っているから）
    expect(seen).not.toBeNull();
    await expect(phone.home.join).toBeVisible();
    await expect(tutorial.dialog).toBeHidden();
  });

  test("次へで最後のコマまで進め、「はじめる」で閉じられる", async ({ page, phone }) => {
    // Arrange
    await phone.home.open();
    const tutorial = tutorialOf(page);
    await tutorial.dialog.waitFor();

    // Act: 次へを押すたびに1コマ進み、最後のコマでは「はじめる」に変わる
    for (let step = 2; step <= STEPS; step++) {
      // 1回ずつ押して、進んだのを見てから次を押す
      // oxlint-disable-next-line eslint/no-await-in-loop -- 画面の操作は1回ずつ押して進んだのを見てから次を押す
      await tutorial.next.click();
      // oxlint-disable-next-line eslint/no-await-in-loop -- 上と同じループで、進んだ表示を待つ
      await expect(tutorial.count).toHaveText(`${step} / ${STEPS}`);
    }
    await tutorial.start.click();

    // Assert
    await expect(tutorial.dialog).toBeHidden();
  });
});

test.describe("初めての訪問（動きを減らさない端末）", () => {
  test.use({ tutorialSeen: false, contextOptions: { reducedMotion: "no-preference" } });

  test("トップを開くと遊び方のアニメが自動で出て、時間で次のコマへ進む", async ({ page, phone }) => {
    // Arrange
    await page.clock.install();
    await phone.home.open();
    const tutorial = tutorialOf(page);
    await expect(tutorial.dialog).toBeVisible();
    await expect(tutorial.count).toHaveText(`1 / ${STEPS}`);

    // Act: 最初のコマの長さだけ時計を進める
    await page.clock.runFor(FIRST_MS);

    // Assert
    await expect(tutorial.count).toHaveText(`2 / ${STEPS}`);
  });

  test("戻るで前のコマへ戻り、一時停止のあいだは進まない", async ({ page, phone }) => {
    // Arrange
    await page.clock.install();
    await phone.home.open();
    const tutorial = tutorialOf(page);
    await tutorial.next.click();
    await expect(tutorial.count).toHaveText(`2 / ${STEPS}`);

    // Act
    await tutorial.back.click();
    await tutorial.pause.click();
    await page.clock.runFor(FIRST_MS * 2);

    // Assert: 1コマ目のまま止まっていて、再生のボタンに変わっている
    await expect(tutorial.count).toHaveText(`1 / ${STEPS}`);
    await expect(tutorial.resume).toBeVisible();
  });
});

test.describe("見たことのある端末", () => {
  test("トップでは出ず、遊び方の「アニメで見る」で開ける。Esc で閉じると、押したボタンに戻る", async ({
    page,
    phone,
  }) => {
    // Arrange
    await phone.home.open();
    const tutorial = tutorialOf(page);
    await expect(tutorial.dialog).toBeHidden();
    await page.getByRole("button", { name: "遊び方" }).click();
    const replay = page.getByRole("button", { name: "アニメで見る" });

    // Act
    await replay.click();
    await expect(tutorial.count).toHaveText(`1 / ${STEPS}`);
    await page.keyboard.press("Escape");

    // Assert
    await expect(tutorial.dialog).toBeHidden();
    await expect(replay).toBeFocused();
  });
});
