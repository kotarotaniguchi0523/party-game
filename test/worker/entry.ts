import { createFetchHandler } from "../../src/server/handler";

// テスト用の入口。TanStack Start はビルドしないと動かないので、受け取った context を返すだけの偽物に差し替える
export { Room } from "../../src/server/room";

export default {
  fetch: createFetchHandler((request, { context }) =>
    Response.json({ start: true, path: new URL(request.url).pathname, context }),
  ),
} satisfies ExportedHandler<Env>;
