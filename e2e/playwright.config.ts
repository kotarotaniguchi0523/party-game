import { defineConfig } from "@playwright/test";
import path from "node:path";

// 別のポートで流したいとき（ほかの開発サーバーと並べるとき）は E2E_PORT で変える
const PORT = Number(process.env.E2E_PORT ?? 5175);
const CI = Boolean(process.env.CI);

/**
 * e2e（`pnpm e2e`）。グループ（project）ごとにディレクトリを分ける。1つだけ流すときは `pnpm e2e:<グループ>`（docs/testing.md）。
 * - navigation: 経路（部屋番号の確かめ、?perf=1、トップからの参加）
 * - effects: 結果発表の演出（動きを許す）
 * - flows: 開発サーバーの本物のルームに何台かの端末でつなぎ、作る → 参加 → 遊ぶ を通す
 * - vrt: 見た目の回帰テスト（`pnpm vrt`。基準の画像は e2e/__screenshots__。差し替え方は docs/visual-regression.md）
 * 開発サーバーを別のポートで立てる。@playwright/test の版は、入っている Chromium に合わせて固定している。
 */
export default defineConfig({
  testDir: ".",
  // 基準の画像はグループのディレクトリによらず e2e/__screenshots__ に置く（設定ファイルからの相対）
  snapshotPathTemplate: "__screenshots__/{arg}{ext}",
  // テストはどれも自分の局面（偽のサーバー）か自分のルーム（本物）を使うので、ファイルの中でも並べて流せる。
  // 端末のコア数だけ並べる（4コアで 50秒 → 31秒。`--workers` で変えられる）
  fullyParallel: true,
  workers: "100%",
  // CI では test.only を残したまま通さない。やり直しはしない（揺れるテストは揺れたまま見えるようにする）
  forbidOnly: CI,
  retries: 0,
  reporter: CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.002, animations: "disabled", caret: "hide" } },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 1,
    contextOptions: { reducedMotion: "reduce" },
    // 落ちたテストの画面を test-results に残す。操作の記録（trace）は CI でだけ取る（取ると手元の VRT が 31秒 → 38秒。
    // 手元で要るときは --trace=on）。CI では test-results を成果物として上げる
    trace: CI ? "retain-on-failure" : "off",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "navigation", testDir: "navigation" },
    // 動きを減らす設定では演出を出さないので、このグループだけ動きを許す
    { name: "effects", testDir: "effects", use: { contextOptions: { reducedMotion: "no-preference" } } },
    // 締め切りは本物のルームの時計で来る（制限時間 15秒 + 猶予 3秒）ので、1つのテストに長めの時間をとる
    { name: "flows", testDir: "flows", timeout: 90_000 },
    { name: "vrt", testDir: "vrt" },
  ],
  webServer: {
    // 手元で開発サーバーを動かしたままでも流せるよう、Vite+ の「1つのプロジェクトに開発サーバーは1つ」の確かめを外す
    command: `vp dev --host 127.0.0.1 --port ${PORT} --strictPort --bypass-lock`,
    cwd: path.resolve(import.meta.dirname, ".."),
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
