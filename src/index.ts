import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { AppError, badRequest, errorBody, tooManyRequests } from "./lib/errors";
import { createLogger, type Logger } from "./lib/logger";

type AppEnv = { Bindings: Env; Variables: { requestId: string; log: Logger } };

/** クライアントから受け取るエラー報告の上限（ログ 1 件は 256 KB で切られるが、もっと手前で止める） */
const CLIENT_ERROR_MAX_BYTES = 8 * 1024;

/**
 * アプリ本体を組み立てる。`routes` にはゲームの API を足す関数を渡す。
 * テストではわざと失敗するルートを足して、エラー処理を確かめる。
 */
export function createApp(routes?: (app: Hono<AppEnv>) => void): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // リクエストごとの ID とロガー。ID は Cloudflare の Ray ID を使い、ダッシュボードのログと突き合わせられるようにする
  app.use(async (c, next) => {
    const requestId = c.req.header("cf-ray") ?? crypto.randomUUID();
    c.set("requestId", requestId);
    c.set(
      "log",
      createLogger(c.env.LOG_LEVEL, {
        requestId,
        environment: c.env.ENVIRONMENT,
        version: c.env.CF_VERSION_METADATA?.id,
      }),
    );
    c.header("x-request-id", requestId);
    await next();
  });

  app.use(secureHeaders());

  // API の連打対策。バインディング側の障害ではリクエストを止めない（fail open）
  app.use("/api/*", async (c, next) => {
    const key = c.req.header("cf-connecting-ip") ?? "unknown";
    let allowed = true;
    try {
      ({ success: allowed } = await c.env.API_RATE_LIMITER.limit({ key }));
    } catch (error) {
      c.get("log").warn("rate limiter unavailable", { error: String(error) });
    }
    if (!allowed) throw tooManyRequests();
    await next();
  });

  app.get("/api/health", (c) =>
    c.json({
      ok: true,
      environment: c.env.ENVIRONMENT,
      version: c.env.CF_VERSION_METADATA?.id ?? null,
      time: new Date().toISOString(),
    }),
  );

  // ブラウザ側で起きたエラーを Workers Logs に集める（Sentry などを使わずに無料枠で完結させる）
  app.post("/api/client-errors", async (c) => {
    const raw = await c.req.text();
    if (raw.length > CLIENT_ERROR_MAX_BYTES) throw new AppError(413, "payload_too_large", "報告が大きすぎます");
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
    c.get("log").warn("client error", {
      source: "client",
      client: {
        message: String(message ?? "").slice(0, 500),
        stack: typeof stack === "string" ? stack.slice(0, 4000) : undefined,
        url: typeof url === "string" ? url.slice(0, 500) : undefined,
        line: typeof line === "number" ? line : undefined,
        column: typeof column === "number" ? column : undefined,
        userAgent: c.req.header("user-agent")?.slice(0, 300),
      },
    });
    return c.body(null, 204);
  });

  routes?.(app);

  app.notFound((c) => c.json(errorBody("not_found", "見つかりません", c.get("requestId")), 404));

  app.onError((error, c) => {
    const requestId = c.get("requestId") ?? c.req.header("cf-ray") ?? "unknown";
    const log = c.get("log") ?? createLogger(c.env.LOG_LEVEL, { requestId });
    const route = { method: c.req.method, path: c.req.path };

    if (error instanceof AppError) {
      // 想定内: 5xx だけ error、4xx は warn（Issues を利用者の操作ミスで埋めない）
      if (error.status >= 500) log.error("request failed", error, { ...route, status: error.status, code: error.code });
      else log.warn("request rejected", { ...route, status: error.status, code: error.code });
      return c.json(errorBody(error.code, error.message, requestId, error.details), error.status);
    }
    if (error instanceof HTTPException) {
      log.warn("request rejected", { ...route, status: error.status });
      return c.json(errorBody("http_error", error.message || "リクエストを処理できません", requestId), error.status);
    }

    // 想定外: 詳細はログにだけ残し、利用者には問い合わせ用の requestId だけ返す
    log.error("unhandled error", error, route);
    return c.json(
      errorBody("internal_error", "サーバーでエラーが起きました。時間をおいてもう一度試してください。", requestId),
      500,
    );
  });

  return app;
}

export default createApp() satisfies ExportedHandler<Env>;
