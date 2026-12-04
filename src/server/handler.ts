import { makeLog, requestIdOf } from "./log";
import { routeParty } from "./party";

/** TanStack Start の受け口。リクエスト ID は context で渡し、サーバー関数とミドルウェアで読む */
export type StartFetch = (request: Request, opts: { context: { requestId: string } }) => Response | Promise<Response>;

// 静的ファイルは Worker を通らないので、同じものを public/_headers でも付ける
const SECURITY_HEADERS: Record<string, string> = {
  "Strict-Transport-Security": "max-age=15552000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  // 既定の no-referrer だと自分のサイト内の呼び出しにも Referer が付かず、Start の CSRF 対策の手がかりが減る
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Permitted-Cross-Domain-Policies": "none",
};

// サーバー関数の URL の頭（TanStack Start の既定。tanstackStart({ serverFns: { base } }) で変えたらここも変える）
const SERVER_FN_BASE = "/_serverFn/";
// サーバー関数の中身は小さいので 16KB まで
const SERVER_FN_MAX_BYTES = 16 * 1024;

/**
 * Worker の入口。/parties/* は WebSocket としてルームへ、残り（画面とサーバー関数）は TanStack Start へ渡す。
 * どのリクエストも 1 行のアクセスログを書き、応答に x-request-id を付ける。テストでは start を差し替える。
 */
export function createFetchHandler(start: StartFetch) {
  return async (request: Request, env: Env): Promise<Response> => {
    const startedAt = Date.now();
    const url = new URL(request.url);
    const requestId = requestIdOf(request);
    const log = makeLog(env, requestId);
    // パスだけを書き、クエリは書かない（GET のサーバー関数は中身を ?payload= に載せるため）
    const accessLog = (res: Response) =>
      log.info("request", { method: request.method, path: url.pathname, status: res.status, ms: Date.now() - startedAt });

    if (url.pathname.startsWith("/parties/")) {
      // WebSocket の 101 応答には見出しを足さない
      const response = (await routeParty(request, env)) ?? new Response("Not Found", { status: 404 });
      accessLog(response);
      return response;
    }

    let response: Response;
    if (
      url.pathname.startsWith(SERVER_FN_BASE) &&
      Number(request.headers.get("content-length") ?? 0) > SERVER_FN_MAX_BYTES
    ) {
      response = new Response("Payload Too Large", { status: 413 });
    } else {
      try {
        response = await start(request, { context: { requestId } });
      } catch (error) {
        // Start が応答を作れなかったとき。詳細はログにだけ残し、利用者には問い合わせ用の ID だけ見せる
        log.error("unhandled error", error, { method: request.method, path: url.pathname });
        response = new Response(`サーバーでエラーが起きました（${requestId}）`, { status: 500 });
      }
    }

    // Start の応答は見出しを変えられないことがあるので、作り直してから足す
    response = new Response(response.body, response);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
    response.headers.set("x-request-id", requestId);
    accessLog(response);
    return response;
  };
}
