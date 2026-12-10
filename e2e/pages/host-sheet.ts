import type { Locator, Page } from "@playwright/test";

/**
 * S5 司会者モードのシート（上の帯の「司会」から開く）と、大事な操作の確認ダイアログ。司会者モードはオンにしてあること。
 * シートは、みんなが盤面や結果を見る局面に進むと自分で閉じる。操作のたびに、開いていなければ開く。
 */
export class HostSheet {
  readonly sheet: Locator;
  readonly confirm: Locator;
  /** 曲を選ぶ一覧（歌手を選んだあとに出る）。 */
  readonly songs: Locator;
  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
    this.sheet = page.getByRole("dialog", { name: "司会者モード" });
    this.confirm = page.getByRole("alertdialog");
    this.songs = this.sheet.getByRole("radiogroup", { name: /^曲を選ぶ/u });
  }

  /** シートを開く。閉じる途中なら閉じ終わるのを待ってから開き直す。 */
  async open(): Promise<void> {
    // React Aria は、閉じる動きのあいだ data-exiting を付ける
    await this.page.locator("[data-exiting]").waitFor({ state: "detached" });
    if (!(await this.sheet.isVisible())) await this.page.getByRole("button", { name: "司会", exact: true }).click();
    await this.sheet.waitFor();
  }

  /** シートの操作のボタン（「ゲームを開始」など）を押す。 */
  async press(action: string): Promise<void> {
    await this.open();
    await this.sheet.getByRole("button", { name: action, exact: true }).click();
  }

  /** 確認のある操作（「答えを開示」など）を押し、確認ダイアログで「はい」を押す。 */
  async pressAndConfirm(action: string): Promise<void> {
    await this.press(action);
    await this.confirm.getByRole("button", { name: "はい" }).click();
  }

  /**
   * 歌手を選ぶ（データセットの並びの `index` 番目）。選んだ歌手はサーバーが受けてから選ばれた形になるので、
   * 押したら、曲の一覧（その歌手の曲）が出るまで待つ。
   */
  async pickArtist(index = 0): Promise<void> {
    await this.open();
    // 選択肢の入力は見えない形で置かれていて、押す位置がずれると別の選択肢に当たるので、見えている行を押す
    const artist = this.sheet
      .getByRole("radiogroup", { name: /^歌手を/u })
      .locator(".pick")
      .nth(index);
    await artist.click();
    await artist.and(this.page.locator("[data-selected]")).waitFor();
    await this.songs.waitFor();
  }

  /** まだ流していない曲のうち最初の1曲を選び、`action`（「盤面を出す」か「次の曲へ」）を押す。 */
  async playNextSong(action: "盤面を出す" | "次の曲へ"): Promise<void> {
    await this.open();
    const song = this.songs.locator(".pick:not([data-disabled])").first();
    await song.click();
    await song.and(this.page.locator("[data-selected]")).waitFor();
    await this.press(action);
  }
}
