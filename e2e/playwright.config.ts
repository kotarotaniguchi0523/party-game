import { defineConfig } from "@playwright/test";
import { resolve } from "node:path";

// 別のポートで流したいとき（ほかの開発サーバーと並べるとき）は E2E_PORT で変える
const PORT = Number(process.env.E2E_PORT ?? 5175);

/**
 * 見た目の回帰テスト（`pnpm vrt`）。基準の画像は e2e/__screenshots__ に置く。差し替え方は docs/visual-regression.md。
 * 開発サーバーを別のポートで立てて撮る。@playwright/test の版は、入っている Chromium に合わせて固定している。
 */
export default defineConfig({
  testDir: ".",
  snapshotPathTemplate: "{testDir}/__screenshots__/{arg}{ext}",
  fullyParallel: true,
  reporter: [["list"]],
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.002, animations: "disabled", caret: "hide" } },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 1,
    contextOptions: { reducedMotion: "reduce" },
  },
  webServer: {
    // 手元で開発サーバーを動かしたままでも流せるよう、Vite+ の「1つのプロジェクトに開発サーバーは1つ」の確かめを外す
    command: `vp dev --host 127.0.0.1 --port ${PORT} --strictPort --bypass-lock`,
    cwd: resolve(import.meta.dirname, ".."),
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
