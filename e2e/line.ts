import type { Page, WebSocketRoute } from "@playwright/test";

/**
 * 端末とルームのあいだの回線（WebSocket の境界）。ふだんは開発サーバーの本物のルームへそのまま通し、
 * `cut` で切れたことにする（つないでいる WebSocket を閉じ、端末をオフラインにし、つなぎ直しも通さない）。
 * `restore` で戻す（オンラインに戻ったことを端末が知り、つなぎ直す）。ルームの WebSocket を開く前に `attach` する。
 */
export class Line {
  private up = true;
  private readonly sockets = new Set<WebSocketRoute>();
  private readonly page: Page;

  private constructor(page: Page) {
    this.page = page;
  }

  static async attach(page: Page): Promise<Line> {
    const line = new Line(page);
    await page.routeWebSocket(/\/parties\/room\//u, async (socket) => line.route(socket));
    return line;
  }

  async cut(): Promise<void> {
    this.up = false;
    await this.page.context().setOffline(true);
    await Promise.all([...this.sockets].map(async (socket) => socket.close()));
    this.sockets.clear();
  }

  async restore(): Promise<void> {
    this.up = true;
    await this.page.context().setOffline(false);
  }

  private async route(socket: WebSocketRoute): Promise<void> {
    if (!this.up) {
      await socket.close();
      return;
    }
    socket.connectToServer();
    this.sockets.add(socket);
  }
}
