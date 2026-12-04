import { AppError, badRequest, errorBody, notFound, tooManyRequests } from "../lib/errors";
import type { Logger } from "../lib/logger";

export interface ApiContext {
  request: Request;
  env: Env;
  url: URL;
  requestId: string;
  log: Logger;
}

export type ApiHandler = (c: ApiContext) => Response | Promise<Response>;

/** キーは "GET /api/health" の形。パスは完全一致だけ（パラメータ付きの経路は持たない） */
export type ApiRoutes = Record<string, ApiHandler>;

/** クライアントから受け取るエラー報告の上限（ログ 1 件は 256 KB で切られるが、もっと手前で止める） */
const CLIENT_ERROR_MAX_BYTES = 8 * 1024;

export const json = (body: unknown, status = 200): Response => Response.json(body, { status });

export const apiRoutes: ApiRoutes = {
  "GET /api/health": ({ env }) =>
    json({
      ok: true,
      environment: env.ENVIRONMENT,
      version: env.CF_VERSION_METADATA?.id ?? null,
      time: new Date().toISOString(),
    }),

  // ブラウザ側で起きたエラーを Workers Logs に集める（Sentry などを使わずに無料枠で完結させる）
  "POST /api/client-errors": async ({ request, log }) => {
    // Content-Length があれば読む前に止める
    const declared = Number(request.headers.get("content-length") ?? 0);
    if (declared > CLIENT_ERROR_MAX_BYTES) throw payloadTooLarge();
    const raw = await request.text();
    if (raw.length > CLIENT_ERROR_MAX_BYTES) throw payloadTooLarge();
    let report: unknown;
    try {
      report = JSON.parse(raw);
    } catch {
      throw badRequest("JSON として読めません");
    }
    if (typeof report !== "object" || report === null || Array.isArray(report))
      throw badRequest("オブジェクトで送ってください");
    const { message, stack, url, line, column } = report as Record<string, unknown>;
    // warn で出す: 利用者の端末側の問題であり、Worker の障害（Issues）とは分けて扱う
    log.warn("client error", {
      source: "client",
      client: {
        message: (typeof message === "string" ? message : (JSON.stringify(message) ?? "")).slice(0, 500),
        stack: typeof stack === "string" ? stack.slice(0, 4000) : undefined,
        url: typeof url === "string" ? url.slice(0, 500) : undefined,
        line: typeof line === "number" ? line : undefined,
        column: typeof column === "number" ? column : undefined,
        userAgent: request.headers.get("user-agent")?.slice(0, 300),
      },
    });
    return new Response(null, { status: 204 });
  },
};

const payloadTooLarge = () => new AppError(413, "payload_too_large", "報告が大きすぎます");

/** /api/* を受ける。連打対策をかけ、経路を引き、例外は JSON のエラーにする */
export async function handleApi(c: ApiContext, routes: ApiRoutes = apiRoutes): Promise<Response> {
  try {
    await rateLimit(c);
    const handler = routes[`${c.request.method} ${c.url.pathname}`];
    if (!handler) throw notFound();
    return await handler(c);
  } catch (error) {
    return errorResponse(error, c);
  }
}

// API の連打対策。バインディング側の障害ではリクエストを止めない（fail open）
async function rateLimit({ env, request, log }: ApiContext): Promise<void> {
  const key = request.headers.get("cf-connecting-ip") ?? "unknown";
  let allowed = true;
  try {
    ({ success: allowed } = await env.API_RATE_LIMITER.limit({ key }));
  } catch (error) {
    log.warn("rate limiter unavailable", { error: String(error) });
  }
  if (!allowed) throw tooManyRequests();
}

export function errorResponse(error: unknown, { request, url, requestId, log }: ApiContext): Response {
  const route = { method: request.method, path: url.pathname };

  if (error instanceof AppError) {
    // 想定内: 5xx だけ error、4xx は warn（Issues を利用者の操作ミスで埋めない）
    if (error.status >= 500) log.error("request failed", error, { ...route, status: error.status, code: error.code });
    else log.warn("request rejected", { ...route, status: error.status, code: error.code });
    return json(errorBody(error.code, error.message, requestId, error.details), error.status);
  }

  // 想定外: 詳細はログにだけ残し、利用者には問い合わせ用の requestId だけ返す
  log.error("unhandled error", error, route);
  return json(
    errorBody("internal_error", "サーバーでエラーが起きました。時間をおいてもう一度試してください。", requestId),
    500,
  );
}
