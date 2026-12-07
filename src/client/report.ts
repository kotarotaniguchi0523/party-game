/**
 * 画面で起きたエラーを、サーバーの `/reports` へ知らせる（Workers Logs の `client error`）。送り方（`navigator.sendBeacon`）、
 * ネットワークの状態、いまのパス、タイマー、ビルドの ID は reporter.ts が渡し、ここには何を送るか、いつ送るかの決まりがある。
 *
 * - 同じ例外は 1 回だけ知らせる。1 つの例外が React の口、経路の画面、window の error と何か所にも届くので、
 *   先に届いた口の種類で知らせ、同じオブジェクトがあとから届いても数えない（React が包んだもの（`cause`）も同じに扱う）。
 * - 同じ指紋（shared/report.ts の `fingerprintOf`）の知らせは、1 つの画面で 1 件だけ送る。まだ送っていなければ `count` を
 *   1 つ増やし、もう送ったあとなら捨てる。違う指紋の知らせは 1 つの画面で `PAGE_REPORT_MAX` 件まで。
 * - 知らせはためて、`BATCH_MS` たったら、たまった数が 1 回で送れる上限になったら、画面を閉じるとき（pagehide、裏に回ったとき）に
 *   まとめて送る。画面が続けられない知らせ（経路の画面、React が投げ出した例外、JS の読み込みの失敗）は、すぐ送る。
 * - オフラインのあいだは送らずにためておき、戻ったとき（online）か、画面を閉じるときに送る。
 *   WebSocket と、要素の読み込みの失敗の知らせは、オフラインなら捨てる（オフラインで切れる、読めないのは当たり前）。送り直しはしない。
 * - よそのスクリプトの誤り（中身の見えない `Script error.`）と、ブラウザの拡張機能の誤りは送らない。
 * - 送るのは種類、文、スタック、パス（クエリとハッシュなし）、ビルドの ID、回数と、決まった形の小さな値だけ。文とスタックからは
 *   URL のクエリと ID の形の文字（参加証）を消す。端末の保存（localStorage）、ニックネーム、画面の文字は送らない。
 * - ここは投げない。送れなくても、もう一度は送らず、自分の失敗も知らせない（知らせが知らせを呼ばない）。
 */
import { isNotFound, isRedirect } from "@tanstack/react-router";
import { CLIENT_BATCH_MAX, COUNT_MAX, fingerprintOf, MESSAGE_MAX, scrubText, STACK_MAX } from "../shared/report";
import type { ClientReport, ReportDetail, ReportKind } from "../shared/report";

/** 1 つの画面で送る知らせ（違う指紋）の数の上限。オフラインのあいだにためた分も、1 回で送れる数に収まる。 */
export const PAGE_REPORT_MAX = CLIENT_BATCH_MAX;
/** 知らせをためておく時間（ミリ秒）。続けて起きた知らせを 1 回で送る。 */
export const BATCH_MS = 2000;

/** 知らせたいこと。`error` は投げられたもの（Error でなくてもよい）。 */
export type Problem = { kind: ReportKind; error: unknown; detail?: ReportDetail };

/**
 * 知らせの送り先と、いまの端末の様子。`send` は本文（JSON）を送る（投げてもよい）。`after` は `ms` ミリ秒あとに `fire` を呼ぶ
 * タイマー。`build` は端末のビルドの ID。
 */
export type ReporterDeps = {
  send: (body: string) => void;
  online: () => boolean;
  path: () => string;
  after: (ms: number, fire: () => void) => unknown;
  build: string;
};

export type Reporter = {
  /** 知らせる。送らないと決めたものは何もしない。 */
  report: (problem: Problem) => void;
  /** ためている知らせを送る（画面を閉じるとき、ネットワークが戻ったとき）。 */
  flush: () => void;
};

export function createReporter({ send, online, path, after, build }: ReporterDeps): Reporter {
  // もう知らせた例外（オブジェクト）。同じものが別の口から届いても数えない
  const known = new WeakSet<object>();
  // 指紋ごとの知らせ。送る前なら、同じ指紋が届くたびに count を足す（送ったあとに足しても本文は変わらない）
  const prints = new Map<string, ClientReport>();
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
  // ためた知らせごとにタイマーを掛ける（1 つの画面で PAGE_REPORT_MAX 個まで）。最初のタイマーがそれまでの分をまとめて送り、
  // あとのタイマーは送るものがなければ何もしない
  const later = () => {
    after(BATCH_MS, () => {
      if (online()) flush();
    });
  };
  const report = (problem: Problem) => {
    const objects = sameErrors(problem);
    if (objects.some((each) => known.has(each))) return;
    for (const each of objects) known.add(each);
    const entry = toReport(problem, path(), build);
    if (!entry) return;
    const connected = online();
    if (!connected && (entry.kind === "socket" || entry.kind === "resource")) return;
    const print = fingerprintOf(entry);
    const same = prints.get(print);
    if (same) {
      same.count = Math.min((same.count ?? 1) + 1, COUNT_MAX);
      return;
    }
    if (prints.size >= PAGE_REPORT_MAX) return;
    prints.set(print, entry);
    waiting.push(entry);
    if (connected && (urgent(entry) || waiting.length >= CLIENT_BATCH_MAX)) flush();
    else later();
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

/**
 * 同じ例外とみなすオブジェクト。投げられたものと、React が包んだときの元（hydration で投げられたものは `cause` に入る）。
 * React のほかの口では `cause` を見ない（アプリが包んだ別の例外を、元の例外と同じとみなさない）。
 */
function sameErrors({ kind, error }: Problem): object[] {
  if (!isObject(error)) return [];
  const { cause } = error as { cause?: unknown };
  return kind === "react" && isObject(cause) ? [error, cause] : [error];
}

function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

/** すぐ送る知らせ。画面が続けられないもので、閉じられる前に届けたい。 */
function urgent({ kind, detail }: ClientReport): boolean {
  // phase は React の口（react）の知らせにだけ付く
  return kind === "route" || kind === "chunk" || detail?.phase === "uncaught";
}

/**
 * React の口（hydrateRoot の onCaughtError、onUncaughtError、onRecoverableError）で受けた例外の知らせ。
 * このアプリのエラーの境界は TanStack Router の経路の境界だけなので、境界が受けた（caught）例外は、経路の「うまく表示できません
 * でした」の画面になったもの（`route`）として知らせる。React は境界の描き直しを確定するところで onCaughtError を呼び、そのあとで
 * 経路の画面の effect（reporter.ts の useReportedError）が走るので、ここで `route` にしないと、画面が続けられない知らせに数えられない。
 * 経路の「見つかりません」と移動（notFound、redirect）は、投げて境界に渡すだけの決まりの形なので知らせない（null）。
 */
export function reactProblem(phase: "caught" | "uncaught" | "recoverable", error: unknown): Problem | null {
  if (phase !== "caught") return { kind: "react", error, detail: { phase } };
  if (isNotFound(error) || isRedirect(error)) return null;
  return { kind: "route", error };
}

/** window のエラーの知らせ（ErrorEvent）のうち、ここが読むところ。 */
type ErrorLike = { error?: unknown; message?: string; filename?: string; lineno?: number; colno?: number };
/** 読み込めなかった要素（script、link、img など）のうち、ここが読むところ。 */
type ElementLike = { tagName: string; src?: string; href?: string; currentSrc?: string };

/**
 * window の `error`、`unhandledrejection`、Vite の `vite:preloadError`（`import()` の読み込みの失敗）を `reporter` に知らせ、
 * ためた知らせを online、pagehide、画面が裏に回ったときに送る。返す関数で外す。
 *
 * 読み込みの失敗（script、link、img の error）は要素で起きて window へは浮かんでこないので、`error` は捕まえる段（capture）で聞く。
 * 要素で起きたものは `resource`、window で起きたもの（例外）は `error` として知らせる（1 つの受け手で分けるので、2 回は知らせない）。
 */
export function listenPage(reporter: Reporter): () => void {
  const onError = (event: Event) => {
    const target = event.target as Partial<ElementLike> | null;
    if (typeof target?.tagName === "string") {
      const problem = resourceProblem(target as ElementLike);
      if (problem) reporter.report(problem);
      return;
    }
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
  // Vite は import() の読み込みに失敗すると、投げる前に window へ知らせる（payload が投げるもの）。既定の動き（投げる）は変えない
  const onChunk = (event: Event) => {
    reporter.report({ kind: "chunk", error: (event as Event & { payload?: unknown }).payload });
  };
  const onHidden = () => {
    if (document.visibilityState === "hidden") reporter.flush();
  };
  addEventListener("error", onError, { capture: true });
  addEventListener("unhandledrejection", onRejection);
  addEventListener("vite:preloadError", onChunk);
  addEventListener("online", reporter.flush);
  addEventListener("pagehide", reporter.flush);
  document.addEventListener("visibilitychange", onHidden);
  return () => {
    removeEventListener("error", onError, { capture: true });
    removeEventListener("unhandledrejection", onRejection);
    removeEventListener("vite:preloadError", onChunk);
    removeEventListener("online", reporter.flush);
    removeEventListener("pagehide", reporter.flush);
    document.removeEventListener("visibilitychange", onHidden);
  };
}

/** 要素の名前（大文字）から、知らせに添える種類。 */
const TAGS: Record<string, "script" | "link" | "img"> = { SCRIPT: "script", LINK: "link", IMG: "img" };

/**
 * 読み込めなかった要素の知らせ。文は読み込もうとした URL のパスだけ（オリジン、クエリ、ハッシュは落とす）。
 * http(s) でないもの（拡張機能、data:、blob:）と、URL のない要素は知らせない（null）。
 */
function resourceProblem(element: ElementLike): Problem | null {
  // 読み込めなかった img の currentSrc は空のことがあるので、空でない最初のもの（どれもなければ "undefined" で、下の形に合わない）
  const url = String([element.currentSrc, element.src, element.href].find(Boolean));
  const where = /^https?:\/\/[^/?#]+(?<path>\/[^?#]*)?/u.exec(url)?.groups;
  if (!where) return null;
  return {
    kind: "resource",
    error: { message: where.path ?? "/" },
    detail: { tag: TAGS[element.tagName.toUpperCase()] ?? "other" },
  };
}

/** ブラウザの拡張機能のスクリプト。 */
const EXTENSION = /(?:chrome|moz|safari|safari-web)-extension:\/\//u;

/** 送る形にする。送らないもの（よそのスクリプト、拡張機能）は null。 */
function toReport({ kind, error, detail }: Problem, where: string, build: string): ClientReport | null {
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
    build,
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
