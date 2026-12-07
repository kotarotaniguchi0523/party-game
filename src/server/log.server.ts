/**
 * 構造化ログ。
 *
 * Workers Logs は JSON で出力したフィールドを自動でインデックスするので、
 * 文字列連結ではなく必ずオブジェクトで出す。warn / error は console.warn / console.error
 * を使い、Workers Issues とログのレベル絞り込みに正しく拾わせる。
 */
type LogLevel = "debug" | "info" | "warn" | "error";
type LogFields = Record<string, unknown>;

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
/** 重さごとに書く console の口。warn と error は Workers Issues とログのレベル絞り込みに拾わせる。 */
const CONSOLE: Record<LogLevel, "log" | "warn" | "error"> = { debug: "log", info: "log", warn: "warn", error: "error" };

/** Error を JSON にできる形へ。cause も 3 段までたどる。 */
export function serializeError(error: unknown, depth = 0): LogFields {
  if (error instanceof Error) {
    const out: LogFields = { name: error.name, message: error.message, stack: error.stack };
    if (error.cause !== undefined && depth < 3) out.cause = serializeError(error.cause, depth + 1);
    return out;
  }
  return { name: "NonError", message: typeof error === "string" ? error : safeStringify(error) };
}

function safeStringify(value: unknown): string {
  try {
    // JSON.stringify は undefined、関数、Symbol に undefined を返す（lib の型は string しか返さないとしている）
    // oxlint-disable-next-line typescript/no-unnecessary-condition
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

/** 構造化ログを書く口。fields は base に足して1行に出す。 */
export type Log = {
  debug: (message: string, fields?: LogFields) => void;
  info: (message: string, fields?: LogFields) => void;
  warn: (message: string, fields?: LogFields) => void;
  error: (message: string, error?: unknown, fields?: LogFields) => void;
};

export function createLogger(minLevel: string | undefined, base: LogFields = {}): Log {
  const threshold = ORDER[minLevel && minLevel in ORDER ? (minLevel as LogLevel) : "info"];
  const emit = (level: LogLevel, message: string, fields?: LogFields) => {
    if (ORDER[level] < threshold) return;
    console[CONSOLE[level]]({ level, message, ...base, ...fields });
  };
  return {
    debug: (message: string, fields?: LogFields) => emit("debug", message, fields),
    info: (message: string, fields?: LogFields) => emit("info", message, fields),
    warn: (message: string, fields?: LogFields) => emit("warn", message, fields),
    error: (message: string, error?: unknown, fields?: LogFields) =>
      emit("error", message, error === undefined ? fields : { ...fields, error: serializeError(error) }),
  };
}

/**
 * リクエスト ID。Cloudflare の Ray ID を使い、ダッシュボードのログや応答の CF-Ray と突き合わせられるようにする。
 * 端末が好きな値を名乗れないよう、外から来た X-Request-Id は読まない。手元の開発で cf-ray がなければ UUID。
 */
export const requestIdOf = (request: Request): string => request.headers.get("cf-ray") ?? crypto.randomUUID();

/**
 * その行を書かせたもの。リクエスト（画面、サーバー関数、WebSocket の接続、ルームの RPC）から来た行には、そのリクエストの ID を付ける。
 * リクエストのない行（ルームのアラーム、WebSocket のメッセージ、休止から起きたとき）には、リクエスト ID に見える値を作らず、
 * きっかけ（`trigger`）を付ける。
 */
export type LogOrigin = { requestId: string } | { trigger: "alarm" | "message" | "wake" };

/** 共通のミドルウェア、サーバー関数、ルームで同じ項目のロガーを作る。`fields` はどの行にも付ける項目（ルームの `room` など）。 */
export const makeLog = (env: Env, origin: LogOrigin, fields: LogFields = {}): Log =>
  createLogger(env.LOG_LEVEL, {
    ...origin,
    ...fields,
    environment: env.ENVIRONMENT,
    version: env.CF_VERSION_METADATA.id,
  });
