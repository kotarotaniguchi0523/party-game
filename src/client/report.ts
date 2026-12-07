/**
 * 画面で起きたエラーを、サーバーの `/reports` へ知らせる（Workers Logs の `client error`）。送り方（`navigator.sendBeacon`）、
 * ネットワークの状態、いまのパスは reporter.ts が渡し、ここには何を送るか、送らないかの決まりがある。
 *
 * - 1 つの画面（読み込みから閉じるまで）で送るのは `PAGE_REPORT_MAX` 件まで。同じ種類と文の知らせは 1 回だけ。
 * - オフラインのあいだは送らずにためておき、戻ったとき（online）か、画面を閉じるとき（pagehide、裏に回ったとき）にまとめて送る。
 *   WebSocket の知らせは、オフラインなら捨てる（オフラインで切れるのは当たり前）。送り直しはしない。
 * - よそのスクリプトの誤り（中身の見えない `Script error.`）と、ブラウザの拡張機能の誤りは送らない。
 * - 送るのは種類、文、スタック、パス（クエリとハッシュなし）と、決まった形の小さな値だけ。文とスタックからは URL のクエリと
 *   ID の形の文字（参加証）を消す。端末の保存（localStorage）、ニックネーム、画面の文字は送らない。
 * - ここは投げない。送れなくても、もう一度は送らず、自分の失敗も知らせない（知らせが知らせを呼ばない）。
 */
import { CLIENT_BATCH_MAX, MESSAGE_MAX, scrubText, STACK_MAX } from "../shared/report";
import type { ClientReport, ReportDetail, ReportKind } from "../shared/report";

/** 1 つの画面で送る知らせの数の上限。オフラインのあいだにためた分も、1 回で送れる数に収まる。 */
export const PAGE_REPORT_MAX = CLIENT_BATCH_MAX;

/** 知らせたいこと。`error` は投げられたもの（Error でなくてもよい）。 */
export type Problem = { kind: ReportKind; error: unknown; detail?: ReportDetail };

/** 知らせの送り先と、いまの端末の様子。`send` は本文（JSON）を送る（投げてもよい）。 */
export type ReporterDeps = { send: (body: string) => void; online: () => boolean; path: () => string };

export type Reporter = {
  /** 知らせる。送らないと決めたものは何もしない。 */
  report: (problem: Problem) => void;
  /** ためている知らせを送る（画面を閉じるとき、ネットワークが戻ったとき）。 */
  flush: () => void;
};

export function createReporter({ send, online, path }: ReporterDeps): Reporter {
  const seen = new Set<string>();
  let waiting: ClientReport[] = [];
  const flush = () => {
    if (waiting.length === 0) return;
    const reports = waiting;
    waiting = [];
    try {
      send(JSON.stringify({ reports }));
    } catch {
      // 送れなくても、送り直さない
    }
  };
  const report = (problem: Problem) => {
    const entry = toReport(problem, path());
    if (!entry) return;
    const key = `${entry.kind}:${entry.message}`;
    if (seen.size >= PAGE_REPORT_MAX || seen.has(key)) return;
    const connected = online();
    if (!connected && entry.kind === "socket") return;
    seen.add(key);
    waiting.push(entry);
    if (connected) flush();
  };
  return {
    report: (problem) => {
      try {
        report(problem);
      } catch {
        // 知らせを作れなくても、画面の動きを止めない
      }
    },
    flush,
  };
}

/** window のエラーの知らせ（ErrorEvent）のうち、ここが読むところ。 */
type ErrorLike = { error?: unknown; message?: string; filename?: string; lineno?: number; colno?: number };

/**
 * window の `error` と `unhandledrejection` を `reporter` に知らせ、ためた知らせを online、pagehide、画面が裏に回ったときに送る。
 * 返す関数で外す。
 */
export function listenPage(reporter: Reporter): () => void {
  const onError = (event: Event) => {
    const { error, message = "", filename = "", lineno = 0, colno = 0 } = event as ErrorLike;
    // Error が渡らない（よそのスクリプトなど）ときは、文と場所だけ
    reporter.report({
      kind: "error",
      error: error ?? { message, stack: filename && `${filename}:${lineno}:${colno}` },
    });
  };
  const onRejection = (event: Event) => {
    reporter.report({ kind: "unhandledrejection", error: (event as PromiseRejectionEvent).reason });
  };
  const onHidden = () => {
    if (document.visibilityState === "hidden") reporter.flush();
  };
  addEventListener("error", onError);
  addEventListener("unhandledrejection", onRejection);
  addEventListener("online", reporter.flush);
  addEventListener("pagehide", reporter.flush);
  document.addEventListener("visibilitychange", onHidden);
  return () => {
    removeEventListener("error", onError);
    removeEventListener("unhandledrejection", onRejection);
    removeEventListener("online", reporter.flush);
    removeEventListener("pagehide", reporter.flush);
    document.removeEventListener("visibilitychange", onHidden);
  };
}

/** ブラウザの拡張機能のスクリプト。 */
const EXTENSION = /(?:chrome|moz|safari|safari-web)-extension:\/\//u;

/** 送る形にする。送らないもの（よそのスクリプト、拡張機能）は null。 */
function toReport({ kind, error, detail }: Problem, where: string): ClientReport | null {
  const { message, stack } = describe(error);
  // よそのオリジンのスクリプトの誤りは、ブラウザが中身を隠して「Script error.」だけにする。直せないので送らない
  if (/^Script error\.?$/u.test(message) && !stack) return null;
  if (stack && EXTENSION.test(stack)) return null;
  // 値のない項目（stack、detail）は、送る JSON から落ちる
  return {
    kind,
    message: scrubText(message).slice(0, MESSAGE_MAX) || "(no message)",
    stack: stack ? scrubText(stack).slice(0, STACK_MAX) : undefined,
    path: where.split(/[?#]/u)[0]!.slice(0, 200) || "/",
    detail,
  };
}

/** 投げられたものの文とスタック。Error でないもの（文字、オブジェクト）は文にする。 */
function describe(error: unknown): { message: string; stack: string | undefined } {
  if (typeof error === "object" && error !== null && "message" in error) {
    const { message, stack } = error as { message: unknown; stack?: unknown };
    return { message: String(message), stack: typeof stack === "string" ? stack : undefined };
  }
  return { message: typeof error === "string" ? error : safeString(error), stack: undefined };
}

function safeString(value: unknown): string {
  try {
    // JSON.stringify は undefined、関数、Symbol に undefined を返す（lib の型は string しか返さないとしている）
    // oxlint-disable-next-line typescript/no-unnecessary-condition
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}
