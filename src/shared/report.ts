/**
 * 画面で起きたエラーの知らせ（端末からサーバーの `/reports` へ送るもの）。端末（src/client/report.ts）と、受けるサーバー
 * （src/server/reports.server.ts）が同じ形と上限を使う。
 */
import * as v from "valibot";

/** 知らせの受け口。ブラウザが自分で送る知らせ（Reporting API）も、ここへ送らせる（応答の見出し `Reporting-Endpoints`）。 */
export const REPORTS_PATH = "/reports";

/**
 * 知らせの種類。
 * - `error`、`unhandledrejection`: window のイベント。
 * - `route`: 経路の「うまく表示できませんでした」の画面（loader か描画で投げた）。
 * - `react`: React の入口（hydrateRoot）の onCaughtError、onUncaughtError、onRecoverableError（`detail.phase` で分ける）。
 * - `resource`: JS、CSS、絵の読み込みの失敗（`detail.tag` が要素の種類）。
 * - `chunk`: 遅れて読み込む JS（`import()`）の失敗。
 * - `socket`: ルームの WebSocket の切れ方と、つなぎ直せたときにかかった時間（`detail.recovered`）。
 * - `protocol`: サーバーから届いたメッセージが決まった形に合わない。
 * - `effect`: 演出（PixiJS）の失敗と、WebGL の context が失われたこと（`detail.stage` が `context`）。
 */
export const REPORT_KINDS = [
  "error",
  "unhandledrejection",
  "route",
  "react",
  "resource",
  "chunk",
  "socket",
  "protocol",
  "effect",
] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

/** 文の長さの上限（文字）。端末はこれに切ってから送り、サーバーは超えたものを断る。 */
export const MESSAGE_MAX = 300;
/** スタックの長さの上限（文字）。 */
export const STACK_MAX = 4096;
const PATH_MAX = 200;
/** 1回に送る知らせの数の上限。端末が1つの画面で送る数の上限と同じ。 */
export const CLIENT_BATCH_MAX = 10;

/** 端末のビルドの ID の長さの上限（文字）。 */
export const BUILD_MAX = 40;
/** 同じ知らせが 1 つの画面で起きた回数として送れる上限。 */
export const COUNT_MAX = 999;

/**
 * 知らせに添える、決まった形の小さな値。WebSocket の close の番号、試した回数、つなぎ直すまでの時間（ミリ秒）とつなぎ直せたか、
 * 演出の名前とどこで失敗したか、React のどの口か、読み込めなかった要素の種類。ここにない項目は送れない（許可リスト）。
 */
const DetailSchema = v.strictObject({
  code: v.optional(v.pipe(v.number(), v.integer())),
  tries: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
  ms: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
  recovered: v.optional(v.boolean()),
  effect: v.optional(v.pipe(v.string(), v.maxLength(40))),
  stage: v.optional(v.picklist(["load", "play", "finish", "context"])),
  phase: v.optional(v.picklist(["caught", "uncaught", "recoverable"])),
  tag: v.optional(v.picklist(["script", "link", "img", "other"])),
});
export type ReportDetail = v.InferOutput<typeof DetailSchema>;

/**
 * 知らせに載せる道のり（クエリとハッシュを落としたパス）。reportPath でだけ作れる。
 * [report/privacy] 道のりでない文字（URL そのもの、location.href）を載せると型が合わない。なぜ: クエリやハッシュに部屋の合言葉や人の名前が入り、
 * 知らせのログに残る。代わりに: reportPath(url) を通す（例: src/client/report.ts の toReport）。
 */
declare const reportPathMark: unique symbol;
type Marked = string & { readonly [reportPathMark]: true };
const isPath = (text: string): boolean => text.startsWith("/") && !text.includes("?") && !text.includes("#");
const ReportPathSchema = v.pipe(
  v.string(),
  v.maxLength(PATH_MAX),
  v.check(isPath),
  v.transform((path) => path as Marked),
);
export type ReportPath = v.InferOutput<typeof ReportPathSchema>;

/** URL ならそのパス。読めなければそのまま。 */
function withoutOrigin(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/** URL かパスから、オリジン、クエリ、ハッシュを落とした道のりを作る（長すぎれば切る。道のりにならなければ "/"）。 */
export function reportPath(url: string): ReportPath {
  const path = withoutOrigin(url).split("?")[0]!.split("#")[0]!.slice(0, PATH_MAX);
  const parsed = v.safeParse(ReportPathSchema, path);
  return parsed.success ? parsed.output : v.parse(ReportPathSchema, "/");
}

const ClientReportSchema = v.strictObject({
  kind: v.picklist(REPORT_KINDS),
  message: v.pipe(v.string(), v.maxLength(MESSAGE_MAX)),
  stack: v.optional(v.pipe(v.string(), v.maxLength(STACK_MAX))),
  path: ReportPathSchema,
  detail: v.optional(DetailSchema),
  // 端末のビルドの ID（ビルドのときに埋める。Worker のバージョンとは別に数える）
  build: v.optional(v.pipe(v.string(), v.maxLength(BUILD_MAX), v.regex(/^[\w.-]+$/u))),
  // 同じ知らせ（同じ指紋）がこの画面で起きた回数。省いたら 1
  count: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(COUNT_MAX))),
});
export type ClientReport = v.InferOutput<typeof ClientReportSchema>;

/** 端末が送る本文（`application/json`）。 */
export const ClientReportsSchema = v.strictObject({
  reports: v.pipe(v.array(ClientReportSchema), v.minLength(1), v.maxLength(CLIENT_BATCH_MAX)),
});

/**
 * 文から、ログに残さないものを消す。URL のクエリとハッシュ（WebSocket の URL には参加証が載る）、`token=` の値、
 * UUID の形の文字（参加証とメンバーの ID）。
 */
export function scrubText(text: string): string {
  return text
    .replaceAll(/(?<url>(?:https?|wss?):\/\/[^\s?#"'`<>]*)[?#][^\s"'`<>)]*/gu, "$<url>")
    .replaceAll(/(?<name>token|memberId)=[^\s&"'`<>)]*/gu, "$<name>=[redacted]")
    .replaceAll(/[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}/giu, "[id]");
}

/** 指紋に使うスタックの行の数。 */
const FRAME_MAX = 3;

/**
 * スタックの上の数行を、ビルドが変わっても同じになる形にする。オリジン、名前に付くハッシュ（`index-AbC12345.js`）、行と列を落とし、
 * ファイルの名前だけを残す。圧縮された関数の名前はビルドごとに変わるので使わない。
 */
export function stackFiles(stack?: string): string[] {
  if (stack === undefined) return [];
  const files = stack
    .split("\n")
    .flatMap((line) => /(?:https?:\/\/[^/\s)]+)?(?<file>\/[^\s):?#]+\.[cm]?[jt]sx?)/u.exec(line)?.groups?.file ?? [])
    .map((file) => file.replace(/-[\w-]{8,}(?=\.[cm]?[jt]sx?$)/u, ""));
  return files.slice(0, FRAME_MAX);
}

/** 文を、起きるたびに変わるところ（数、ID）をならした形にする。指紋と、まとめて数えるときの見出しに使う。 */
export function normalizeMessage(message: string): string {
  return scrubText(message).replaceAll(/\d+/gu, "N").replaceAll(/\s+/gu, " ").trim().slice(0, 120);
}

/**
 * 知らせの指紋（16 文字の 16 進）。同じ原因の知らせが同じ値になるよう、種類、種類ごとの小さな値（演出の名前と段、React の口、
 * 要素の種類、close の番号）、ならした文、スタックの上のファイルから作る。端末（同じ知らせを 1 回にまとめる）とサーバー（数える鍵）が
 * 同じ関数を使う。サーバーは端末の値を信じず、自分で作り直す。
 */
export function fingerprintOf(report: Pick<ClientReport, "kind" | "message" | "stack" | "detail">): string {
  const { kind, message, stack, detail = {} } = report;
  const sub = [detail.effect, detail.stage, detail.phase, detail.tag, detail.code, detail.recovered]
    .map((value) => (value === undefined ? "" : String(value)))
    .join(",");
  const text = [kind, sub, normalizeMessage(message), ...stackFiles(stack)].join("|");
  return hashOf(text, 16_777_619) + hashOf(text, 1_540_483_477);
}

/**
 * 32 ビットのハッシュ（文字を足して奇数を掛ける。FNV に近い）を 8 文字の 16 進で。暗号ではなく、まとめる鍵に使う。
 * 掛ける数を変えた 2 つを並べて 64 ビットにする。
 */
function hashOf(text: string, prime: number): string {
  let hash = 0;
  for (const char of text) hash = Math.imul(hash + (char.codePointAt(0) ?? 0), prime);
  // Math.imul は符号つきの 32 ビットを返す。2^32 を足して割った余りで、符号なしにする
  return ((hash + 2 ** 32) % 2 ** 32).toString(16).padStart(8, "0");
}

/** 数えるときのパス。部屋番号を `:code` に置き換え、知らないパスは `/other` にまとめる（鍵の種類を増やさない）。 */
export function routeOf(path: string): "/" | "/new" | "/room/:code" | "/other" {
  if (path === "/" || path === "/new") return path;
  return /^\/room\/\d{4}\/?$/u.test(path) ? "/room/:code" : "/other";
}
