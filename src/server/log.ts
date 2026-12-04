import { createLogger } from "../lib/logger";

/**
 * リクエスト ID。Cloudflare の Ray ID を使い、ダッシュボードのログや応答の CF-Ray と突き合わせられるようにする。
 * 端末が好きな値を名乗れないよう、外から来た X-Request-Id は読まない。手元の開発で cf-ray がなければ UUID。
 */
export const requestIdOf = (request: Request): string => request.headers.get("cf-ray") ?? crypto.randomUUID();

/** 共通のミドルウェア、サーバー関数、ルームで同じ項目のロガーを作る */
export const makeLog = (env: Env, requestId: string) =>
  createLogger(env.LOG_LEVEL, {
    requestId,
    environment: env.ENVIRONMENT,
    version: env.CF_VERSION_METADATA?.id,
  });

export type Log = ReturnType<typeof makeLog>;
