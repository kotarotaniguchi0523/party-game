import handler from "@tanstack/react-start/server-entry";
import { routeParty } from "./server/party.server";
import { receiveReports } from "./server/reports.server";
import { REPORTS_PATH } from "./shared/report";

// ルームの Durable Object。cloudflare.config.ts の exports と同じ名前で書き出す
export { Room } from "./server/room.server";

export default {
  async fetch(request, env) {
    // WebSocket はルームへ（Start のミドルウェアは通らない）
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/parties/")) return routeParty(request, env);
    // 画面からのエラーの知らせ（sendBeacon と Reporting API）。Start のサーバー関数の形では送れない
    if (pathname === REPORTS_PATH) return receiveReports(request, env);
    // 無い静的ファイルに HTML を返さない
    if (pathname.startsWith("/assets/")) return new Response(null, { status: 404 });
    // 画面とサーバー関数は Start へ。2 つめの引数はリクエストの設定として読まれるので、Workers の env は渡さない
    return handler.fetch(request);
  },
} satisfies ExportedHandler<Env>;
