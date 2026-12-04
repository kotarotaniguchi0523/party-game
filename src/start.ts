import { createCsrfMiddleware, createStart } from "@tanstack/react-start";

/**
 * src/start.ts を置くと Start が自動で入れていたサーバー関数の CSRF 対策が外れる（開発中に警告が出るだけ）。
 * あとでミドルウェアを足したときに静かに外れないよう、最初から自分で入れておく。
 */
const csrf = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
});

export const startInstance = createStart(() => ({
  requestMiddleware: [csrf],
}));

declare module "@tanstack/react-start" {
  interface Register {
    // 入口（src/server.ts）が start.fetch に渡す context。ミドルウェアとサーバー関数の context に入る
    server: { requestContext: { requestId: string } };
  }
}
