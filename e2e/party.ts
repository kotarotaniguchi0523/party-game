import type { Browser, BrowserContext } from "@playwright/test";
import { Line } from "./line";
import type { Choice } from "./pages/new-room-page";
import { Phone } from "./pages/phone";
import { markTutorialSeen } from "./tutorial-seen";

/** 作ったルームの部屋番号と、作った端末（`host` で作ったときは、司会者モードをオンにして参加した端末）。 */
export type Host = { code: string; host: Phone };

/**
 * 開発サーバーの本物のルーム（Durable Object）に、何台かの端末（別々のブラウザのコンテキスト）でつなぐ。
 * テストごとに新しいルームを作るので、ほかのテストと同時に流してもぶつからない。端末はテストの終わりに閉じる。
 */
export class Party {
  private readonly browser: Browser;
  private readonly contexts: BrowserContext[] = [];

  constructor(browser: Browser) {
    this.browser = browser;
  }

  /** 新しい端末（参加証も履歴もない、別のコンテキスト）。遊び方のアニメは見たことにしておく。 */
  async phone(): Promise<Phone> {
    const context = await this.browser.newContext();
    this.contexts.push(context);
    await markTutorialSeen(context);
    return new Phone(await context.newPage());
  }

  /** 新しい端末で設定を選んでルームを作り、部屋番号を返す。作った端末は、そのルームの参加の画面のまま。 */
  private async createRoom(choices: Choice[] = []): Promise<Host> {
    const host = await this.phone();
    await host.newRoom.open();
    // 画面の操作は1つずつ順に行う（並べて押すと、どちらが効くか決まらない）
    // oxlint-disable-next-line eslint/no-await-in-loop -- 設定の選択を1つずつ順に押す
    for (const choice of choices) await host.newRoom.choose(choice);
    const code = await host.newRoom.createRoom();
    return { code, host };
  }

  /** ルームを作り、作った端末で「たろう」としてチーム1に参加して、司会者モードをオンにする。 */
  async host(choices: Choice[] = []): Promise<Host> {
    const created = await this.createRoom(choices);
    await created.host.entrance.joinAs("たろう", "チーム1");
    await created.host.room.lobbyTeams.waitFor();
    await created.host.room.turnOnHostMode();
    return created;
  }

  /** 新しい端末で部屋番号のルームを開き、ニックネームとチームを選んで参加して、ロビーに入るまで待つ。 */
  async join(code: string, nickname: string, team: string): Promise<Phone> {
    const phone = await this.phone();
    await enter(phone, code, nickname, team);
    return phone;
  }

  /** {@link join} と同じだが、回線（{@link Line}）を通してつなぐ。回線を切ったり戻したりできる。 */
  async joinOnLine(code: string, nickname: string, team: string): Promise<{ phone: Phone; line: Line }> {
    const phone = await this.phone();
    const line = await Line.attach(phone.page);
    await enter(phone, code, nickname, team);
    return { phone, line };
  }

  async close(): Promise<void> {
    await Promise.all(this.contexts.map(async (context) => context.close()));
  }
}

/** 部屋番号のルームを開き、ニックネームとチームを選んで参加して、ロビーのチームの一覧に自分が載るまで待つ。 */
async function enter(phone: Phone, code: string, nickname: string, team: string): Promise<void> {
  await phone.entrance.open(code);
  await phone.entrance.joinAs(nickname, team);
  await phone.room.lobbyTeams.getByText(nickname).waitFor();
}
