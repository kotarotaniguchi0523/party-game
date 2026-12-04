/**
 * 構造化ログ。
 *
 * Workers Logs は JSON で出力したフィールドを自動でインデックスするので、
 * 文字列連結ではなく必ずオブジェクトで出す。warn / error は console.warn / console.error
 * を使い、Workers Issues とログのレベル絞り込みに正しく拾わせる。
 */
export type LogLevel = "debug" | "info" | "warn" | "error";

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export type LogFields = Record<string, unknown>;

export interface Logger {
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, error?: unknown, fields?: LogFields): void;
  child(fields: LogFields): Logger;
}

function parseLevel(value: string | undefined): LogLevel {
  return value && value in ORDER ? (value as LogLevel) : "info";
}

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
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

export function createLogger(minLevel: string | undefined, base: LogFields = {}): Logger {
  const threshold = ORDER[parseLevel(minLevel)];

  const emit = (level: LogLevel, message: string, fields?: LogFields) => {
    if (ORDER[level] < threshold) return;
    const entry = { level, message, ...base, ...fields };
    if (level === "error") console.error(entry);
    else if (level === "warn") console.warn(entry);
    else console.log(entry);
  };

  return {
    debug: (message, fields) => emit("debug", message, fields),
    info: (message, fields) => emit("info", message, fields),
    warn: (message, fields) => emit("warn", message, fields),
    error: (message, error, fields) =>
      emit("error", message, error === undefined ? fields : { ...fields, error: serializeError(error) }),
    child: (fields) => createLogger(minLevel, { ...base, ...fields }),
  };
}
