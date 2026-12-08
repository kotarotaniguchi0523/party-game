import { routeParty } from "../../src/server/party.server";

// テスト用の入口。Vitest の中の Start のプラグインはコードを変換するだけで、Start の入口（src/server.ts の Start のハンドラー）は
// 動かさないので、src/server.ts のうち WebSocket の振り分けだけを持つ
export { Room } from "../../src/server/room.server";

export default { fetch: routeParty } satisfies ExportedHandler<Env>;
