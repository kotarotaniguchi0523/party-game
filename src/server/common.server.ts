import type { Log } from "./log.server";

/** サーバー関数の中身は小さいので 16KB まで */
export const SERVER_FN_MAX_BYTES = 16 * 1024;

// 静的ファイルは Worker を通らないので、同じものを public/_headers でも付ける
const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Strict-Transport-Security": "max-age=15552000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  // 既定の no-referrer だと自分のサイト内の呼び出しにも Referer が付かず、CSRF 対策の最後の手がかりが消える
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

/** 応答に見出しとリクエスト ID を付ける（Start の応答の見出しはその場で書き換えられる） */
export function decorate(response: Response, requestId: string): Response {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
  response.headers.set("x-request-id", requestId);
  return response;
}

/**
 * サーバー関数を読む前に止める理由（状態の番号）。通すなら undefined。
 * POST は Content-Length で大きさを見る（ないときも 413）。
 */
export async function serverFnRejection(request: Request, env: Env, log: Log): Promise<number | undefined> {
  if (request.method === "POST") {
    const length = request.headers.get("content-length");
    if (length === null || !(Number(length) <= SERVER_FN_MAX_BYTES)) return 413;
  }
  return (await rateLimited(request, env, log)) ? 429 : undefined;
}

/** 連打対策。接続元の IP ごとに数え、バインディングの障害では止めずに通す（fail open）。 */
export async function rateLimited(request: Request, env: Env, log: Log): Promise<boolean> {
  try {
    const key = request.headers.get("cf-connecting-ip") ?? "unknown";
    const { success } = await env.API_RATE_LIMITER.limit({ key });
    return !success;
  } catch (error) {
    log.warn("rate limiter unavailable", { error: String(error) });
    return false;
  }
}

/** 1 リクエスト 1 行のログ。Start はサーバー関数の例外を 500 の応答に変えるので、重さは状態の番号で決める */
export function logResponse(log: Log, fields: { method: string; path: string; status: number; ms: number }): void {
  if (fields.status >= 500) log.error("request failed", undefined, fields);
  else if (fields.status >= 400) log.warn("request rejected", fields);
  else log.info("request", fields);
}

/** 同じオリジンの画面から来たリクエスト（WebSocket の接続）。Origin のないものは通さない（CSRF の対策）。 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  return origin !== null && origin === new URL(request.url).origin;
}
