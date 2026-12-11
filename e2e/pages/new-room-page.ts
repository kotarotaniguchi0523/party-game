import type { Locator, Page } from "@playwright/test";

/** 選べる設定。項目の名前（初期コイン、曲数、制限時間）と、選ぶ札の文字（「15秒」など）。 */
export type Choice = { label: "初期コイン" | "曲数" | "制限時間"; option: string };

/** S2 ゲーム設定（`/new`）。設定を選んでルームを作成。 */
export class NewRoomPage {
  readonly create: Locator;
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
    this.create = page.getByRole("button", { name: "ルームを作成" });
  }

  /** 開いて、画面が動き出す（hydration）まで待つ。動き出す前に押しても何も起きない。 */
  async open(): Promise<void> {
    await this.page.goto("/new");
    await this.page.waitForLoadState("networkidle");
  }

  /** 設定の札（「制限時間」の「15秒」など）。選んだ札は data-selected で塗る。 */
  segment({ label, option }: Choice): Locator {
    return this.page.getByRole("radiogroup", { name: label }).getByText(option, { exact: true });
  }

  /** 設定の札を選ぶ。 */
  async choose(choice: Choice): Promise<void> {
    await this.segment(choice).click();
  }

  /** ルームを作り、そのルームの参加の画面に移るまで待って、部屋番号を返す。 */
  async createRoom(): Promise<string> {
    await this.create.click();
    await this.page.waitForURL(/\/room\/\d{4}$/u);
    return this.page.url().slice(-4);
  }
}
