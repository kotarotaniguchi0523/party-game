import { routeParty } from "../../src/server/party";

// テスト用の入口。TanStack Start はビルドしないと動かないので、src/server.ts のうち WebSocket の振り分けだけを持つ
export { Room } from "../../src/server/room";

export default {
  async fetch(request, env) {
    return (await routeParty(request, env)) ?? new Response("Not Found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
