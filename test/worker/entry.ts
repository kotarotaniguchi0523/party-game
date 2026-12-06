import { routeParty } from "../../src/server/party.server";

// テスト用の入口。TanStack Start はビルドしないと動かないので、src/server.ts のうち WebSocket の振り分けだけを持つ
export { Room } from "../../src/server/room.server";

export default { fetch: routeParty } satisfies ExportedHandler<Env>;
