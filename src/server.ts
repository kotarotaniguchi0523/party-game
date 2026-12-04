import start from "@tanstack/react-start/server-entry";
import { createFetchHandler } from "./server/handler";

// ルームの Durable Object。cloudflare.config.ts の exports と同じ名前で書き出す
export { Room } from "./server/room";

// Start には Workers の env を渡さない（2 つめの引数はリクエストの設定として読まれる）。bindings は cloudflare:workers から読む
export default {
  fetch: createFetchHandler((request, opts) => start.fetch(request, opts)),
} satisfies ExportedHandler<Env>;
