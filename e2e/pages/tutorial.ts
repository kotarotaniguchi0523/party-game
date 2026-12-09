import type { Locator, Page } from "@playwright/test";

/** 遊び方のアニメのダイアログと、その中のボタン。 */
export type Tutorial = Record<
  "dialog" | "count" | "spoken" | "skip" | "next" | "back" | "pause" | "resume" | "start",
  Locator
>;

/** 遊び方のアニメ（src/components/Tutorial.tsx）。 */
export function tutorialOf(page: Page): Tutorial {
  const dialog = page.getByRole("dialog", { name: "遊び方" });
  return {
    dialog,
    /** 何コマ目か（「2 / 5」）。 */
    count: dialog.getByText(/^\d+ \/ \d+$/u),
    /** 読み上げる説明（見えない。読み上げるときだけ文が入る）。 */
    spoken: dialog.locator('[aria-live="polite"]'),
    skip: dialog.getByRole("button", { name: "スキップ" }),
    next: dialog.getByRole("button", { name: "次へ" }),
    back: dialog.getByRole("button", { name: "戻る" }),
    pause: dialog.getByRole("button", { name: "一時停止" }),
    resume: dialog.getByRole("button", { name: "再生" }),
    start: dialog.getByRole("button", { name: "はじめる" }),
  };
}
