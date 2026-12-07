/**
 * 画面で起きたエラーの知らせ（端末からサーバーの `/reports` へ送るもの）。端末（src/client/report.ts）と、受けるサーバー
 * （src/server/reports.server.ts）が同じ形と上限を使う。
 */
import * as v from "valibot";

/** 知らせの受け口。ブラウザが自分で送る知らせ（Reporting API）も、ここへ送らせる（応答の見出し `Reporting-Endpoints`）。 */
export const REPORTS_PATH = "/reports";

/**
 * 知らせの種類。`error` と `unhandledrejection` は window のイベント、`route` は経路の「うまく表示できませんでした」の画面
 * （loader か描画で投げた）、`socket` はルームの WebSocket の切れ方、`effect` は演出（PixiJS）の失敗。
 */
const REPORT_KINDS = ["error", "unhandledrejection", "route", "socket", "effect"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

/** 文の長さの上限（文字）。端末はこれに切ってから送り、サーバーは超えたものを断る。 */
export const MESSAGE_MAX = 300;
/** スタックの長さの上限（文字）。 */
export const STACK_MAX = 4096;
const PATH_MAX = 200;
/** 1回に送る知らせの数の上限。端末が1つの画面で送る数の上限と同じ。 */
export const CLIENT_BATCH_MAX = 5;

/** 知らせに添える、決まった形の小さな値。WebSocket の close の番号と試した回数、演出の名前とどこで失敗したか。 */
const DetailSchema = v.strictObject({
  code: v.optional(v.pipe(v.number(), v.integer())),
  tries: v.optional(v.pipe(v.number(), v.integer())),
  effect: v.optional(v.pipe(v.string(), v.maxLength(40))),
  stage: v.optional(v.picklist(["load", "play", "finish"])),
});
export type ReportDetail = v.InferOutput<typeof DetailSchema>;

const ClientReportSchema = v.strictObject({
  kind: v.picklist(REPORT_KINDS),
  message: v.pipe(v.string(), v.maxLength(MESSAGE_MAX)),
  stack: v.optional(v.pipe(v.string(), v.maxLength(STACK_MAX))),
  // パスだけ（クエリとハッシュは送らない）
  path: v.pipe(v.string(), v.maxLength(PATH_MAX), v.regex(/^\/[^?#]*$/u)),
  detail: v.optional(DetailSchema),
});
export type ClientReport = v.InferOutput<typeof ClientReportSchema>;

/** 端末が送る本文（`application/json`）。 */
export const ClientReportsSchema = v.strictObject({
  reports: v.pipe(v.array(ClientReportSchema), v.minLength(1), v.maxLength(CLIENT_BATCH_MAX)),
});

/**
 * 文から、ログに残してはいけないものを消す。URL のクエリとハッシュ（WebSocket の URL には参加証が載る）、`token=` の値、
 * UUID の形の文字（参加証とメンバーの ID）。
 */
export function scrubText(text: string): string {
  return text
    .replaceAll(/(?<url>(?:https?|wss?):\/\/[^\s?#"'`<>]*)[?#][^\s"'`<>)]*/gu, "$<url>")
    .replaceAll(/(?<name>token|memberId)=[^\s&"'`<>)]*/gu, "$<name>=[redacted]")
    .replaceAll(/[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}/giu, "[id]");
}
