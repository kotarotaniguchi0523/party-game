import type { Locator, Page } from "@playwright/test";

/** S1 トップ（`/`）。ルームを作る、部屋番号で入る。 */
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

  /** 開いて、画面が動き出す（hydration）まで待つ。動き出す前に打った文字は捨てられる。 */
  async open(): Promise<void> {
    await this.page.goto("/");
    await this.page.waitForLoadState("networkidle");
  }

  /**
   * 部屋番号の欄に、1文字ずつ打つ。打ち終えたら参加するが押せるようになるまで待ち、押せないままなら消して打ち直す（3回まで）。
   * 動き出す前に打った文字は捨てられる。networkidle で待っても、ほかのテストと並べて開発サーバーが混んでいると、
   * 読み終えてから動き出すまでのあいだに打ってしまうことがある（CI で参加するが押せないまま落ちた）。
   */
  async type(text: string, tries = 3): Promise<void> {
    await this.roomCode.clear();
    await this.roomCode.pressSequentially(text);
    try {
      await this.join.and(this.page.locator(":enabled")).waitFor({ timeout: 3000 });
    } catch (error) {
      if (tries <= 1) throw error;
      await this.type(text, tries - 1);
    }
  }
}
