import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start";
import { env } from "cloudflare:workers";
import { decorate, logResponse, serverFnRejection } from "./server/common.server";
import { makeLog, requestIdOf } from "./server/log.server";

// 画面とサーバー関数に共通でかける: リクエスト ID、1 リクエスト 1 行のログ、見出し、サーバー関数の大きさと連打の制限
const common = createMiddleware().server(async ({ next, request, pathname, handlerType }) => {
  const requestId = requestIdOf(request);
  const log = makeLog(env, { requestId });
  // パスだけを書き、クエリは書かない（GET のサーバー関数は中身を ?payload= に載せるため）
  const route = { method: request.method, path: pathname };
  const started = Date.now();

  try {
    if (handlerType === "serverFn") {
      const status = await serverFnRejection(request, env, log);
      // 投げた Response を Start はそのまま応答にする（サーバー関数なら呼び出し側で例外になる）
      if (status !== undefined) throw decorate(new Response(null, { status }), requestId);
    }
    // Start のミドルウェアの next は結果を返す関数で、Node のコールバックではない（返す前にログを書く）
    // oxlint-disable-next-line node/callback-return -- Start のミドルウェアの next は結果を返す関数で、Node のコールバックではない（返す前にログを書く）
    const result = await next({ context: { requestId, log } });
    decorate(result.response, requestId);
    logResponse(log, { ...route, status: result.response.status, ms: Date.now() - started });
    return result;
  } catch (error) {
    if (error instanceof Response) logResponse(log, { ...route, status: error.status, ms: Date.now() - started });
    else log.error("request failed", error, route);
    throw error;
  }
});

/**
 * src/start.ts を置くと Start が自動で入れていたサーバー関数の CSRF 対策が外れる（開発中に警告が出るだけ）。
 * あとでミドルウェアを足したときに静かに外れないよう、最初から自分で入れておく。
 */
const csrf = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
});

export const startInstance = createStart(() => ({
  requestMiddleware: [common, csrf],
}));
