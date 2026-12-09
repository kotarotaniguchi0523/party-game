import { env } from "cloudflare:workers";
import { getServerByName, Server } from "partyserver";
import type { Connection, ConnectionContext, WSMessage } from "partyserver";
import { datasets, dataVersion } from "virtual:datasets";
import type { JoinRoomResult, RoomPeek } from "../shared/protocol";
import type { Settings } from "../shared/rules";
import { requestIdOf } from "./log.server";
import { peerOf, portsOf } from "./room/infra/do.server";
import type { Who } from "./room/service/ports";
import { createRoomService } from "./room/service/room-service";
import type { RoomService } from "./room/service/room-service";

/** `getServerByName` の props。起こしたサーバー関数のリクエスト ID で、起きたとき（onStart）のログに付ける。 */
type Props = { requestId?: string };

/**
 * ルームの Durable Object（部屋番号ごとに1つ）。入口をサービス（room/service/room-service.ts）に渡すだけの殻で、
 * 外のもの（保存先、アラーム、接続）は room/infra/do.server.ts がつくる。
 */
export class Room extends Server<Env> {
  // 待っている間は稼働時間として数えない（Hibernation API）
  static options = { hibernate: true };

  #service: RoomService | null = null;

  /** このルームのサービス。起きたとき（onStart）に作る。部屋番号（`this.name`）は起きたときには分かっている。 */
  get #room(): RoomService {
    this.#service ??= createRoomService(
      portsOf(
        {
          name: this.name,
          env: this.env,
          ctx: this.ctx,
          broadcast: (text) => {
            this.broadcast(text);
          },
          connections: () => this.getConnections<Who>(),
        },
        // いま入っているデータセット。作るルームはこれを一緒に置き、新しい版を上げても使い続ける
        { version: dataVersion, datasets },
      ),
    );
    return this.#service;
  }

  // 休止から起きるたびに呼ばれる。締切時刻を過ぎていれば締め切り、次の配信に載せる
  async onStart(props?: Props): Promise<void> {
    // 端末の生存確認（ping）には、休止から起こさずに pong を返す
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    // サーバー関数の RPC で起きたときはそのリクエスト ID を付ける。接続、メッセージ、アラームで起きたときは分からない
    await this.#room.start(props?.requestId);
  }

  onConnect(connection: Connection<Who>, ctx: ConnectionContext): void {
    const params = new URL(ctx.request.url).searchParams;
    const pass = { memberId: params.get("memberId") ?? "", token: params.get("token") ?? "" };
    this.#room.connect(peerOf(connection), pass, requestIdOf(ctx.request));
  }

  onMessage(connection: Connection<Who>, raw: WSMessage): void {
    this.#room.message(peerOf(connection), raw);
  }

  onError(_connection: Connection<Who>, error: unknown): void {
    this.#room.error(error);
  }

  async onAlarm(): Promise<void> {
    await this.#room.alarm();
  }

  // ---- サーバー関数から呼ぶ（Durable Object の RPC） ----

  // `requestId` は呼んだサーバー関数のリクエスト ID。この呼び出しで書くログに付け、サーバー関数のログと突き合わせられるようにする

  /** この部屋番号でルームを作る。使われている番号なら false。 */
  create(settings: Settings, requestId: string): boolean {
    return this.#room.create(settings, requestId);
  }

  peek(): RoomPeek | null {
    return this.#room.peek();
  }

  join(input: { nickname: string; teamId: string | null }, requestId: string): JoinRoomResult {
    return this.#room.join(input, requestId);
  }
}

// 同じ Worker の Durable Object へのバインディングは cloudflare.config.ts から型が付かない（worker を名前で指すため）ので、ここで1回だけ付ける
// `requestId` は呼ぶサーバー関数のリクエスト ID。ルームがこの呼び出しで休止から起きたら、起きたときのログに付ける
export const roomOf = async (code: string, requestId: string): Promise<DurableObjectStub<Room>> =>
  getServerByName<Env, Room, Props>(env.ROOM as DurableObjectNamespace<Room>, code, { props: { requestId } });
