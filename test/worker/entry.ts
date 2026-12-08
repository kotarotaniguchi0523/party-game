import { routeParty } from "../../src/server/party.server";

// テスト用の入口。src/server.ts のうち WebSocket の振り分けだけを持ち、テストを Start のハンドラー（Vitest の中での動きは試験段階）に頼らせない
export { Room } from "../../src/server/room.server";

export default { fetch: routeParty } satisfies ExportedHandler<Env>;
