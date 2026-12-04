import { type Connection, Server, type WSMessage } from "partyserver";
import { createLogger } from "../lib/logger";

/**
 * ルームの Durable Object（部屋番号ごとに 1 つ）。
 * いまは接続を受けて挨拶を返すだけ。進行のルールは Durable Object に依存しない RoomCore に置く予定。
 */
export class Room extends Server<Env> {
  // 待っている間は稼働時間として数えない（Hibernation API）
  static options = { hibernate: true };

  onConnect(connection: Connection): void {
    connection.send(JSON.stringify({ type: "hello", room: this.name, connectionId: connection.id }));
  }

  onMessage(connection: Connection, message: WSMessage): void {
    connection.send(JSON.stringify({ type: "echo", message: typeof message === "string" ? message : null }));
  }

  /** サーバー関数から呼ぶ（Durable Object の RPC）。requestId はログをリクエストとつなぐために受け取る */
  async describe(requestId: string): Promise<{ room: string; connections: number }> {
    createLogger(this.env.LOG_LEVEL, { requestId, room: this.name }).debug("room described");
    return { room: this.name, connections: [...this.getConnections()].length };
  }
}
