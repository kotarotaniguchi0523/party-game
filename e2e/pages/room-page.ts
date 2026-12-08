import type { Locator, Page } from "@playwright/test";

/**
 * ルームの画面（参加証のある端末の `/room/$code`）。上の帯と、局面ごとの画面（ロビー、盤面、ラウンド結果、最終結果）。
 * 読むところは役割（role）と見える文字で探す。役割も文字もない絵（残高の数字、演出の canvas）だけ、画面のクラスで探す。
 */
export class RoomPage {
  // 上の帯
  /** 残り時間（BET受付中だけ出る）。 */
  readonly timer: Locator;
  /** 司会者の操作のシートを開くボタン（司会者モードのときだけ出る）。 */
  readonly hostOpen: Locator;
  /** 司会者モードをオンにしようとしたら、ほかの人がオンだったときに出る「司会者を代わりますか？」。 */
  readonly takeOver: Locator;
  /** 切れてつなぎ直しているあいだの知らせ。 */
  readonly reconnecting: Locator;
  /** 上の帯の、自チームの残高の数字。 */
  readonly myCoins: Locator;

  // ロビー
  /** ロビーのチームとメンバーの一覧。 */
  readonly lobbyTeams: Locator;
  /** ロビーのいまの設定の値（初期コイン、曲数、制限時間の順）。 */
  readonly settingValues: Locator;

  // 盤面
  /** 曲を待っているあいだの見出し。 */
  readonly waiting: Locator;
  /** 盤面とラウンド結果の曲名。 */
  readonly songTitle: Locator;
  /** 盤面のワードのカード（名前は「ワード 3.5倍、賭け 100枚」）。並びはどの端末でも同じ。 */
  readonly cards: Locator;
  /** 曲名を出してから BETスタートまでの、盤面の見出しの下の一言。 */
  readonly beforeBet: Locator;
  /** 締め切ったあとの「BET受付終了」の札。締め切りは制限時間のあとなので、待つときは `waitFor()`（テストの時間まで待つ）。 */
  readonly closed: Locator;

  // ラウンド結果、最終結果
  /** 開示した曲の正解ワードの一覧。 */
  readonly answers: Locator;
  /** 最終結果の優勝チームの最終コイン。 */
  readonly winnerCoins: Locator;
  /** 演出の層に置かれた canvas（PixiJS）。 */
  readonly effectCanvases: Locator;
  /** 結果の画面の下の受け皿（払い出した金貨の山）。 */
  readonly coinSpill: Locator;

  private readonly page: Page;

  constructor(page: Page) {
    this.page = page;
    const topbar = page.getByRole("banner");
    this.timer = page.getByRole("timer");
    this.hostOpen = topbar.getByRole("button", { name: "司会", exact: true });
    this.takeOver = page.getByRole("alertdialog", { name: "司会者を代わりますか？" });
    this.reconnecting = page.getByRole("status").filter({ hasText: "つなぎ直しています" });
    // 残高の数字は札（listitem）の中の名前のない数字なので、画面のクラスで探す
    this.myCoins = topbar.locator(".standing[data-mine] .standing-coins");
    this.lobbyTeams = page.getByRole("region", { name: "チーム" });
    this.settingValues = page.getByRole("main").getByRole("definition");
    this.waiting = page.getByRole("main").getByText("曲を待っています");
    this.songTitle = page.getByRole("main").getByRole("heading", { level: 1 });
    this.cards = page.getByRole("main").getByRole("button", { name: /倍/u });
    this.beforeBet = page.getByText("BETスタートまでチップは置けません");
    this.closed = page.getByRole("status").filter({ hasText: "BET受付終了" });
    this.answers = page.getByRole("list", { name: "正解ワード" });
    this.winnerCoins = page.getByText("最終コイン");
    // 演出の層と受け皿は読み上げない（aria-hidden）絵なので、画面のクラスで探す
    this.effectCanvases = page.locator(".coin-layer canvas");
    this.coinSpill = page.locator(".spill");
  }

  /** 上の帯の、いまのラウンドの表示（「ラウンド 2/5」）。 */
  round(text: string): Locator {
    return this.page.getByRole("banner").getByText(text, { exact: true });
  }

  /** ラウンド結果の見出し（「ラウンド 1 の結果」）。 */
  roundResult(round: number): Locator {
    return this.page.getByText(`ラウンド ${round} の結果`, { exact: true });
  }

  /** 開く。参加証はもう置いてある（参加したか、偽のサーバーが置いた）。 */
  async open(code: string): Promise<void> {
    await this.page.goto(`/room/${code}`);
  }

  /**
   * 右上のメニューで司会者モードをオンにしようとする。ほかの人がオンにしていれば、代わるかを聞かれる
   * （{@link takeOver}）。オンになったかは、聞かれたことに答えるまで決まらないので確かめない。
   */
  async askHostMode(): Promise<void> {
    await this.page.getByRole("button", { name: "メニュー" }).click();
    await this.page.getByRole("switch", { name: "司会者モード" }).click({ force: true });
  }

  /** 右上のメニューで、司会者モードをオンにする。 */
  async turnOnHostMode(): Promise<void> {
    await this.page.getByRole("button", { name: "メニュー" }).click();
    // オン・オフはサーバーが持つので、押したあと、サーバーの返事が届いて「司会」ボタンが出るまで待つ
    await this.page.getByRole("switch", { name: "司会者モード" }).click({ force: true });
    await this.hostOpen.waitFor();
    await this.page.keyboard.press("Escape");
  }

  /** チップ（10、50、100、500）を選び、`card` 番目のカードをタップして賭ける。 */
  async bet(amount: number, card: number): Promise<void> {
    await this.page.getByRole("radio", { name: String(amount), exact: true }).click();
    await this.cards.nth(card).click();
  }

  /**
   * 演出の層に canvas が一度でも置かれたかを、ページの中で数え始める（置いてすぐ片付けても数える）。
   * 返す関数で、それまでに置かれた数を読む。
   */
  async countCanvases(): Promise<() => Promise<number>> {
    await this.page.evaluate(() => {
      const root = document.documentElement;
      root.dataset.canvases = "0";
      new MutationObserver((records) => {
        const added = records.flatMap((record) => [...record.addedNodes]).filter((node) => node.nodeName === "CANVAS");
        root.dataset.canvases = String(Number(root.dataset.canvases) + added.length);
      }).observe(document.body, { childList: true, subtree: true });
    });
    return async () => this.page.evaluate(() => Number(document.documentElement.dataset.canvases));
  }

  /** 演出を早送りするため、画面の左の端をタップする。 */
  async tapScreen(): Promise<void> {
    await this.page.mouse.click(10, 400);
  }
}
