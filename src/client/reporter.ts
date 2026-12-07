/**
 * この画面の知らせの送り手（report.ts）を、ブラウザ（navigator.sendBeacon、navigator.onLine、location、window のイベント）に
 * つなぐだけ。判断は report.ts にある。ブラウザの中でだけ動く（Node のテストは report.ts を確かめる）。
 */
import { useEffect } from "react";
import { REPORTS_PATH } from "../shared/report";
import { createReporter, listenPage } from "./report";
import type { Problem, Reporter } from "./report";

let page: Reporter | undefined;

/** この画面の送り手に知らせる。入れる前（サーバーで描くとき）は何もしない。 */
export function reportProblem(problem: Problem): void {
  page?.report(problem);
}

/** 送り手を入れる（画面で 1 回だけ。2 回目からは何もしない）。 */
export function installReporter(): void {
  if (page) return;
  page = createReporter({ send, online: () => navigator.onLine, path: () => location.pathname });
  listenPage(page);
}

/**
 * 画面を閉じるところでも届くよう、sendBeacon で送る（ブラウザが送り終えるまで持つ。同じオリジンなので Origin が付く）。
 * 受け付けられなかったら（大きすぎるなど）keepalive の fetch で送る。どちらも返事は待たない。
 */
function send(body: string): void {
  const blob = new Blob([body], { type: "application/json" });
  if (navigator.sendBeacon(REPORTS_PATH, blob)) return;
  void fetch(REPORTS_PATH, { method: "POST", body: blob, keepalive: true }).catch(() => {
    // 送れなくても、送り直さない
  });
}

/** 経路の「うまく表示できませんでした」の画面に出た例外を、1 回だけ知らせる。 */
export function useReportedError(error: unknown): void {
  useEffect(() => {
    reportProblem({ kind: "route", error });
  }, [error]);
}
