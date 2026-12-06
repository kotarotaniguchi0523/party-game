import type { Locator, Page } from "@playwright/test";

/** ルームの入口（`/room/$code` で参加証がないとき）。参加のフォーム。 */
export class EntrancePage {
  readonly nickname: Locator;
  readonly join: Locator;
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
    this.nickname = page.getByLabel("ニックネーム");
    this.join = page.getByRole("button", { name: "参加する" });
  }

  /** 開いて、画面が動き出す（hydration）まで待つ。 */
  async open(code: string): Promise<void> {
    await this.page.goto(`/room/${code}`);
    await this.page.waitForLoadState("networkidle");
  }

  /** ニックネームとチーム（「チーム1」など）を選んで参加する。チームの札の名前には人数が添えてある（「チーム1 0人」）。 */
  async joinAs(nickname: string, team: string): Promise<void> {
    await this.nickname.fill(nickname);
    await this.page.getByRole("radio", { name: new RegExp(`^${team}\\s*\\d+人$`, "u") }).check({ force: true });
    await this.join.click();
  }
}
