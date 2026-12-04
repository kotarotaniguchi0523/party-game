import type { ContentfulStatusCode } from "hono/utils/http-status";

/**
 * 想定内のエラー（入力不正・見つからない・混雑など）。
 * これを throw すると onError が status と code をそのまま JSON で返す。
 * 想定外のエラーはすべて 500 になり、詳細はログにだけ残る。
 */
export class AppError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;
  /** クライアントに見せてよい追加情報だけを入れる */
  readonly details?: Record<string, unknown>;

  constructor(
    status: ContentfulStatusCode,
    code: string,
    message: string,
    options?: { details?: Record<string, unknown>; cause?: unknown },
  ) {
    super(message, { cause: options?.cause });
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = options?.details;
  }
}

export const badRequest = (message: string, details?: Record<string, unknown>) =>
  new AppError(400, "bad_request", message, { details });
export const notFound = (message = "見つかりません") => new AppError(404, "not_found", message);
export const tooManyRequests = () =>
  new AppError(429, "rate_limited", "リクエストが多すぎます。少し待ってからもう一度試してください。");

export interface ErrorBody {
  error: { code: string; message: string; requestId: string; details?: Record<string, unknown> };
}

export function errorBody(
  code: string,
  message: string,
  requestId: string,
  details?: Record<string, unknown>,
): ErrorBody {
  return { error: { code, message, requestId, ...(details ? { details } : {}) } };
}
