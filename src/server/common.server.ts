import { isNotFound, isRedirect } from "@tanstack/react-router";
import { REPORTS_PATH } from "../shared/report";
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
  // ブラウザが自分で送る知らせ（落ちた画面の crash、deprecation など。Reporting API）の送り先。src/server/reports.server.ts が受ける
  "Reporting-Endpoints": `default="${REPORTS_PATH}"`,
};

/** 応答に見出しとリクエスト ID を付ける（Start の応答の見出しはその場で書き換えられる） */
export function decorate(response: Response, requestId: string): Response {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.headers.set(name, value);
  response.headers.set("x-request-id", requestId);
  return response;
}

/**
 * 本文の大きさ（Content-Length）が `maxBytes` 以内と書いてあるか。書いていないか、数でなければ false（大きすぎるとみなす）。
 */
export function declaresWithin(request: Request, maxBytes: number): boolean {
  const length = request.headers.get("content-length");
  return length !== null && Number(length) <= maxBytes;
}

/**
 * サーバー関数を読む前に止める理由（状態の番号）。通すなら undefined。
 * POST は Content-Length で大きさを見る（ないときも 413）。
 */
export async function serverFnRejection(request: Request, env: Env, log: Log): Promise<number | undefined> {
  const tooLarge = request.method === "POST" && !declaresWithin(request, SERVER_FN_MAX_BYTES);
  if (tooLarge) return 413;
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

/**
 * サーバー関数の handler を流し、投げたものを例外ごと `error` で書いてから投げ直す。Start は例外を 500 の応答に変えるので、
 * 書かなければスタックが残らず、Issues がまとめられない。経路の「見つかりません」（notFound）と移動（redirect）は流れの一部なので書かない。
 * 入力の検査（validator）は handler より前なので、ここを通らない（検査の失敗にはニックネームなどの入力がそのまま入る）。
 */
export async function loggingFailures<T>(log: Log, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const routing = isNotFound(error) || isRedirect(error);
    if (!routing) log.error("server function failed", error);
    throw error;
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
