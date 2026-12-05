import { routeParty } from "../../src/server/party";

// テスト用の入口。TanStack Start はビルドしないと動かないので、src/server.ts のうち WebSocket の振り分けだけを持つ
export { Room } from "../../src/server/room";

export default { fetch: routeParty } satisfies ExportedHandler<Env>;
