/**
 * 画面からのエラーの知らせ（`POST /reports`）を受けて、Workers Logs に 1 件 1 行で書く。TanStack Start を通さず、
 * 入口（src/server.ts）がここへ回す。端末の `navigator.sendBeacon` と、ブラウザが自分で送る Reporting API の知らせは、
 * サーバー関数の決まった形（CSRF の見出し）で送れないため。
 *
 * - 端末の知らせ（`application/json`、src/client/report.ts）: `client error` を `warn` で書く。
 * - ブラウザの知らせ（`application/reports+json`、応答の見出し `Reporting-Endpoints` で頼む）: 決まった種類だけを
 *   `browser report` で書く（落ちた画面の crash、CSP、COOP/COEP などは `warn`、deprecation と intervention は `info`）。
 *
 * どちらも `error` にはしない（端末の誤りやボットで Issues を埋めない）。断るときは中身を読まずに状態の番号だけを返し、
 * 自分では `debug`（検証だけ）でしか書かない（断った知らせでログを増やさない）。
 */
import * as v from "valibot";
import { ClientReportsSchema, MESSAGE_MAX, scrubText } from "../shared/report";
import type { ClientReport } from "../shared/report";
import { declaresWithin, decorate, isSameOrigin } from "./common.server";
import { makeLog, requestIdOf } from "./log.server";
import type { Log } from "./log.server";

/** 本文の大きさの上限。端末の知らせは 5 件でも 25KB を超えないが、ブラウザの知らせの束に合わせて少し余らせる。 */
export const REPORT_MAX_BYTES = 32 * 1024;
/** ブラウザの知らせを 1 回で受ける数の上限（Chrome はおよそ 1 分ごとにまとめて送る）。 */
const BROWSER_BATCH_MAX = 10;

/** 書くブラウザの知らせの種類と重さ。ほかの種類は書かずに捨てる。 */
const BROWSER_TYPES: Readonly<Record<string, "info" | "warn">> = {
  crash: "warn",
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

/** 書く 1 行（重さ、見出し、項目）。 */
type Line = { level: "info" | "warn"; message: string; fields: Record<string, unknown> };

/** `/reports` へのリクエストを受ける。どの知らせも書けたら 204、ほかは断った理由の番号（本文なし）。 */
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
  // 知らせ 1 件ごとに数える。連打対策のバインディングが落ちているときは書かない（知らせでログの枠を使い切らない）
  const key = request.headers.get("cf-connecting-ip") ?? "unknown";
  const allowed = await Promise.all(
    lines.map(async () =>
      env.REPORT_RATE_LIMITER.limit({ key })
        .then(({ success }) => success)
        .catch(() => false),
    ),
  );
  const written = lines.filter((_, i) => allowed[i]);
  for (const line of written) log[line.level](line.message, line.fields);
  return written.length === lines.length ? 204 : 429;
}

/** 本文を確かめて、書く行にする。形が合わなければ null。 */
function linesOf(type: string, text: string, userAgent: string): Line[] | null {
  const agent = userAgent.slice(0, 256);
  if (type === "application/json") {
    const parsed = v.safeParse(v.pipe(v.string(), v.parseJson(), ClientReportsSchema), text);
    return parsed.success ? parsed.output.reports.map((report) => clientLine(report, agent)) : null;
  }
  const parsed = v.safeParse(v.pipe(v.string(), v.parseJson(), BrowserReportsSchema), text);
  return parsed.success ? parsed.output.flatMap((report) => browserLines(report, agent)) : null;
}

/** `/room/1234` のような、ルームの画面のパスなら部屋番号。 */
const roomOf = (path: string): string | undefined => /^\/room\/(?<code>\d{4})(?:\/|$)/u.exec(path)?.groups?.code;

function clientLine({ kind, message, stack, path, detail }: ClientReport, userAgent: string): Line {
  return {
    level: "warn",
    message: "client error",
    fields: {
      source: "client",
      kind,
      path,
      room: roomOf(path),
      // 端末でも消しているが、受ける側でも消す（古い端末や、端末を通らない送り主）
      error: { message: scrubText(message), stack: stack === undefined ? undefined : scrubText(stack) },
      detail,
      userAgent,
    },
  };
}

/** ブラウザの知らせの行。書かない種類なら行はない。 */
function browserLines({ type, url, body }: BrowserReport, userAgent: string): Line[] {
  const level = Object.hasOwn(BROWSER_TYPES, type) ? BROWSER_TYPES[type] : undefined;
  if (level === undefined) return [];
  const path = pathOf(url);
  return [
    {
      level,
      message: "browser report",
      fields: { source: "client", kind: "browser", type, path, room: roomOf(path), body: pick(body ?? {}), userAgent },
    },
  ];
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname.slice(0, 200);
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
