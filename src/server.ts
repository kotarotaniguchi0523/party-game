import handler from "@tanstack/react-start/server-entry";
import { routeParty } from "./server/party";

// ルームの Durable Object。cloudflare.config.ts の exports と同じ名前で書き出す
export { Room } from "./server/room";

export default {
  async fetch(request, env) {
    // WebSocket はルームへ（Start のミドルウェアは通らない）。該当するルームがなければ 404
    if (new URL(request.url).pathname.startsWith("/parties/"))
      return (await routeParty(request, env)) ?? new Response("Not Found", { status: 404 });
    // 画面とサーバー関数は Start へ。2 つめの引数はリクエストの設定として読まれるので、Workers の env は渡さない
    return handler.fetch(request);
  },
} satisfies ExportedHandler<Env>;
