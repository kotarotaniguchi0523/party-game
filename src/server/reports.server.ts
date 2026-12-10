/**
 * 画面からのエラーの知らせ（`POST /reports`）を受ける。TanStack Start を通さず、入口（src/server.ts）がここへ回す。
 * 端末の `navigator.sendBeacon` と、ブラウザが自分で送る Reporting API の知らせは、サーバー関数の決まった形（CSRF の見出し）で
 * 送れないため。
 *
 * - 端末の知らせ（`application/json`、src/client/report.ts）。
 * - ブラウザの知らせ（`application/reports+json`、応答の見出し `Reporting-Endpoints` で頼む）。決まった種類だけを受け、ほかは捨てる。
 *
 * 受けた知らせ 1 件ごとに、2 か所へ書く。
 * - Workers Analytics Engine に 1 点（src/server/telemetry.server.ts）。間引かずに数える。
 * - Workers Logs に中身の 1 行。同じ指紋（同じ原因）は 1 分に数行まで（`REPORT_DETAIL_LIMITER`）。100 台が同じエラーを出しても、
 *   Logs の無料枠を知らせで使い切らない。
 *
 * Logs の重さは知らせの重さ（`severityOf`）で決める。画面が使えなくなった知らせ（fatal）だけを `error` で書き、Workers Issues に
 * まとめさせて、メールの知らせを飛ばす。ほかは `warn` か `info`（端末の誤りやボットで Issues を埋めない）。
 * 断るときは中身を読まずに状態の番号だけを返し、自分では `debug`（検証だけ）でしか書かない（断った知らせでログを増やさない）。
 */
import * as v from "valibot";
import {
  ClientReportsSchema,
  fingerprintOf,
  MESSAGE_MAX,
  normalizeMessage,
  reportPath,
  routeOf,
  scrubText,
  stackFiles,
} from "../shared/report";
import type { ClientReport, ReportPath } from "../shared/report";
import { declaresWithin, decorate, isSameOrigin } from "./common.server";
import { makeLog, requestIdOf } from "./log.server";
import type { Log } from "./log.server";
import { writeTelemetry } from "./telemetry.server";
import type { Severity, Telemetry } from "./telemetry.server";

/**
 * 本文の大きさの上限。端末の知らせは最大で CLIENT_BATCH_MAX（10）件 ×（文 300 + スタック 4,096 + パス 200 + ビルド 40
 * + 小さな値と JSON の囲み およそ 300）≒ 49,400 バイト（ASCII のとき）。32 KB では足りないので 64 KB にする。
 * sendBeacon が 1 回に送れる量（64 KiB）とも同じ。ブラウザの知らせ（10 件 × URL 2,048 と body）もこの中に収まる。
 */
export const REPORT_MAX_BYTES = 64 * 1024;
/** ブラウザの知らせを 1 回で受ける数の上限（Chrome はおよそ 1 分ごとにまとめて送る）。 */
const BROWSER_BATCH_MAX = 10;

/**
 * 受けるブラウザの知らせの種類と重さ。ほかの種類は書かずに捨てる。落ちた画面（crash）は fatal、決まりに反したもの
 * （CSP、COOP/COEP など）とネットワークの失敗は warn、これから使えなくなるもの（deprecation）とブラウザの介入は info。
 */
const BROWSER_TYPES: Readonly<Record<string, Severity>> = {
  crash: "fatal",
  "csp-violation": "warn",
  coep: "warn",
  coop: "warn",
  "integrity-violation": "warn",
  "network-error": "warn",
  "permissions-policy-violation": "warn",
  "document-policy-violation": "warn",
  deprecation: "info",
  intervention: "info",
};

/** ブラウザの知らせの body から書く項目。文字はクエリを消して短く切り、数と真偽はそのまま。入れ子のものは書かない。 */
const BROWSER_BODY_KEYS = [
  "reason",
  "id",
  "message",
  "sourceFile",
  "lineNumber",
  "columnNumber",
  "effectiveDirective",
  "blockedURL",
  "disposition",
  "featureId",
  "is_top_level",
  "visibility_state",
  "type",
  "phase",
  "status_code",
] as const;

const BodySchema = v.optional(v.nullable(v.record(v.string(), v.unknown())));
const BrowserReportsSchema = v.pipe(
  v.array(
    v.object({
      type: v.pipe(v.string(), v.maxLength(64)),
      url: v.pipe(v.string(), v.maxLength(2048)),
      body: BodySchema,
    }),
  ),
  v.minLength(1),
  v.maxLength(BROWSER_BATCH_MAX),
);
type BrowserReport = v.InferOutput<typeof BrowserReportsSchema>[number];

/**
 * 受けた知らせ 1 件。Workers Logs の 1 行（見出し、項目、fatal のときに Issues にまとめさせる例外の名前、文、スタック）と、
 * Analytics Engine の 1 点。`fingerprint` は Logs を間引く鍵。
 */
type Line = {
  fingerprint: string;
  severity: Severity;
  message: string;
  /** 道のり（path）は reportPath で作ったものだけ（[report/privacy]）。 */
  fields: { path?: ReportPath | "" } & Record<string, unknown>;
  issue: Issue;
  telemetry: Telemetry;
};
type Issue = { name: string; message: string; stack?: string };

/** `/reports` へのリクエストを受ける。どの知らせも受けたら 204、ほかは断った理由の番号（本文なし）。 */
export async function receiveReports(request: Request, env: Env): Promise<Response> {
  const requestId = requestIdOf(request);
  const log = makeLog(env, { requestId });
  const status = await accept(request, env, log);
  if (status !== 204) log.debug("client report rejected", { status });
  return decorate(new Response(null, { status }), requestId);
}

async function accept(request: Request, env: Env, log: Log): Promise<number> {
  if (request.method !== "POST") return 405;
  // sendBeacon も Reporting API も、同じオリジンへの POST には Origin を付ける（Chrome で確かめた）
  if (!isSameOrigin(request)) return 403;
  if (!declaresWithin(request, REPORT_MAX_BYTES)) return 413;
  const type = (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (type !== "application/json" && type !== "application/reports+json") return 415;

  const lines = linesOf(type, await request.text(), request.headers.get("user-agent") ?? "");
  if (lines === null) return 400;
  // 接続元の IP ごとに、知らせ 1 件ずつ数える。超えた分と、連打対策のバインディングが落ちているときは、数えも書きもしない
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  const allowed = await Promise.all(lines.map(async () => allows(env.REPORT_RATE_LIMITER, ip)));
  const accepted = lines.filter((_, i) => allowed[i]);
  // 中身は指紋ごとに間引いて書く（落ちているときも書かない）。間引いた知らせも数える
  const detailed = await Promise.all(accepted.map(async (line) => allows(env.REPORT_DETAIL_LIMITER, line.fingerprint)));
  for (const [i, line] of accepted.entries()) {
    writeTelemetry(env, line.telemetry);
    if (detailed[i] === true) write(log, line);
  }
  return accepted.length === lines.length ? 204 : 429;
}

/** 連打対策のバインディングが `key` を通すか。落ちているとき（投げたとき）は通さない。 */
async function allows(limiter: RateLimit, key: string): Promise<boolean> {
  try {
    const { success } = await limiter.limit({ key });
    return success;
  } catch {
    return false;
  }
}

function write(log: Log, line: Line): void {
  if (line.severity === "fatal") log.error(line.message, errorOf(line.issue), line.fields);
  else if (line.severity === "info") log.info(line.message, line.fields);
  else log.warn(line.message, line.fields);
}

/** 本文を確かめて、受ける知らせにする。形が合わなければ null。 */
function linesOf(type: string, text: string, userAgent: string): Line[] | null {
  const agent = userAgent.slice(0, 256);
  if (type === "application/json") {
    const parsed = v.safeParse(v.pipe(v.string(), v.parseJson(), ClientReportsSchema), text);
    return parsed.success ? parsed.output.reports.map((report) => clientLine(report, agent)) : null;
  }
  const parsed = v.safeParse(v.pipe(v.string(), v.parseJson(), BrowserReportsSchema), text);
  return parsed.success ? parsed.output.flatMap((report) => browserLines(report, agent)) : null;
}

/** `/room/1234` のような、ルームの画面のパスなら部屋番号（Logs にだけ書く。Analytics Engine には書かない）。 */
const roomOf = (path: string): string | undefined => /^\/room\/(?<code>\d{4})(?:\/|$)/u.exec(path)?.groups?.code;

/**
 * 端末の知らせの重さ。画面が使えなくなったもの（経路のエラー画面、React が受け止められなかった例外、遅れて読み込む JS や
 * script の読み込みの失敗）は fatal。直すべき例外（window のエラー、React が受け止めた例外、決まった形に合わないメッセージ）は error。
 * 環境で起きうるもの（WebSocket の切断、演出、絵や CSS の読み込み、React がやり直せたもの）は warn。つなぎ直せた切断は info。
 */
function severityOf({ kind, detail = {} }: ClientReport): Severity {
  switch (kind) {
    case "route":
    case "chunk":
      return "fatal";
    case "react":
      if (detail.phase === "uncaught") return "fatal";
      return detail.phase === "recoverable" ? "warn" : "error";
    case "resource":
      return detail.tag === "script" ? "fatal" : "warn";
    case "socket":
      return detail.recovered === true ? "info" : "warn";
    case "effect":
      return "warn";
    case "error":
    case "unhandledrejection":
    case "protocol":
      return "error";
  }
}

function clientLine(report: ClientReport, userAgent: string): Line {
  const { kind, message, stack, path, detail = {}, build, count } = report;
  const severity = severityOf(report);
  const fingerprint = fingerprintOf(report);
  const route = routeOf(path);
  // 端末でも消しているが、受ける側でも消す（古い端末や、端末を通らない送り主）
  const error = { message: scrubText(message), stack: stack === undefined ? undefined : scrubText(stack) };
  return {
    fingerprint,
    severity,
    message: severity === "fatal" ? `client fatal: ${kind}` : "client error",
    fields: {
      source: "client",
      kind,
      severity,
      fingerprint,
      path,
      route,
      room: roomOf(path),
      build,
      count,
      error,
      detail: report.detail,
      userAgent,
    },
    issue: { name: kind, ...error },
    telemetry: {
      event: "client",
      fingerprint,
      severity,
      route,
      userAgent,
      kind,
      sub: [detail.effect, detail.stage, detail.phase, detail.tag].filter((part) => part !== undefined).join("/"),
      build,
      message: normalizeMessage(message),
      file: stackFiles(stack)[0],
      count,
      code: detail.code,
      tries: detail.tries,
      ms: detail.ms,
      recovered: detail.recovered,
    },
  };
}

/**
 * Workers Issues にまとめさせる例外。名前、文、スタックは知らせのものにする（ここで作った例外のスタック、つまりサーバーの
 * 呼び出しの跡を混ぜない）。
 */
function errorOf({ name, message, stack }: Issue): Error {
  const error = new Error(message);
  error.name = name;
  error.stack = stack;
  return error;
}

/** ブラウザの知らせの body から、Analytics Engine の sub に使う項目（はじめに文字であるもの）。 */
const BROWSER_SUB_KEYS = ["reason", "effectiveDirective", "featureId", "id", "type"] as const;

/** ブラウザの知らせの行。受けない種類なら行はない。 */
function browserLines({ type, url, body }: BrowserReport, userAgent: string): Line[] {
  const severity = Object.hasOwn(BROWSER_TYPES, type) ? BROWSER_TYPES[type] : undefined;
  if (severity === undefined) return [];
  const path = pathOf(url);
  const route = routeOf(path);
  const fields = pick(body ?? {});
  const fingerprint = `browser:${type}`;
  const text = (key: string) => {
    const value = fields[key];
    return typeof value === "string" ? value : undefined;
  };
  return [
    {
      fingerprint,
      severity,
      message: severity === "fatal" ? `browser fatal: ${type}` : "browser report",
      fields: {
        source: "client",
        kind: "browser",
        type,
        severity,
        fingerprint,
        path,
        route,
        room: roomOf(path),
        body: fields,
        userAgent,
      },
      issue: { name: type, message: text("reason") ?? type },
      telemetry: {
        event: "browser",
        fingerprint,
        severity,
        route,
        userAgent,
        kind: type,
        sub: BROWSER_SUB_KEYS.map((key) => text(key))
          .find((value) => value !== undefined)
          ?.slice(0, 40),
        message: normalizeMessage(text("message") ?? ""),
        file: stackFiles(text("sourceFile"))[0],
      },
    },
  ];
}

/** ページの道のり。URL として読めなければ空（道のりがない）。 */
function pathOf(url: string): ReportPath | "" {
  try {
    return reportPath(new URL(url).pathname);
  } catch {
    return "";
  }
}

/** body のうち書く項目だけを、書ける値にして並べる（BROWSER_BODY_KEYS の順）。 */
function pick(body: Record<string, unknown>): Record<string, string | number | boolean> {
  return Object.fromEntries(
    BROWSER_BODY_KEYS.flatMap((key) => {
      const value = loggable(body[key]);
      return value === undefined ? [] : [[key, value] as const];
    }),
  );
}

/** 書ける値。文字はクエリを消して短く切り、数と真偽はそのまま。入れ子のものなど、ほかは書かない（undefined）。 */
function loggable(value: unknown): string | number | boolean | undefined {
  switch (typeof value) {
    case "string":
      return scrubText(value).slice(0, MESSAGE_MAX);
    case "number":
    case "boolean":
      return value;
    default:
      return undefined;
  }
}
