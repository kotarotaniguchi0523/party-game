import type { Locator, Page } from "@playwright/test";

/** S1 トップ（`/`）。ルームを作成、部屋番号で入る。 */
export class HomePage {
  /** 部屋番号の入力欄。 */
  readonly roomCode: Locator;
  /** 部屋番号で参加するボタン。 */
  readonly join: Locator;
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
    this.roomCode = page.getByLabel("部屋番号で参加");
    this.join = page.getByRole("button", { name: "参加する" });
  }

  /** 開いて、読み込みが落ち着く（networkidle）まで待つ。動き出す（hydration）とは限らないが、先に打った番号はトップが拾う。 */
  async open(): Promise<void> {
    await this.page.goto("/");
    await this.page.waitForLoadState("networkidle");
  }

  /**
   * 遊び方を開く。動き出す（hydration）前に押した遊び方は開かない。開発サーバーが最初の画面を変換し終えるまでは、
   * 読み込みが落ち着いても動き出さないことがあるので、React が遊び方のボタンを受け持つ（props を付ける）まで待ってから押す。
   */
  async openRules(): Promise<void> {
    const toggle = this.page.getByRole("button", { name: "遊び方" });
    const button = await toggle.elementHandle();
    await this.page.waitForFunction(
      (element) => Object.keys(element).some((key) => key.startsWith("__reactProps$")),
      button,
    );
    await toggle.click();
  }

  /** 部屋番号の欄に、1文字ずつ打つ。 */
  async type(text: string): Promise<void> {
    await this.roomCode.pressSequentially(text);
  }
}
