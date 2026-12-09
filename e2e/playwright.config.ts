import { defineConfig } from "@playwright/test";
import path from "node:path";

// 別のポートで流したいとき（ほかの開発サーバーと並べるとき）は E2E_PORT で変える
const PORT = Number(process.env.E2E_PORT ?? 5175);
const CI = Boolean(process.env.CI);

/**
 * e2e（`pnpm e2e`）。グループごとにディレクトリを分ける。1つだけ流すときは `pnpm e2e:<グループ>`（ディレクトリで絞る）。
 * - effects: 結果発表の当たりの演出を本物の WebGL で描き、結果の画面の受け皿に金貨を注ぐ（ファイルで動きを許す）
 * - flows: 開発サーバーの本物のルームに何台かの端末でつなぎ、作る → 参加 → 遊ぶ → もう一度 を通す。回線が切れて戻ったときの追いつき（ファイルで時間を長くとる）。
 *   開発サーバーでしか起こせない、トップが動き出す前の操作も
 * - vrt: 見た目の回帰テスト（`pnpm vrt`。基準の画像は e2e/__screenshots__/ci。比べるのは CI だけ）
 * グループを project にはしない。project が変わるとワーカー（ブラウザ）を立て直すので、全部を流すと 6秒ほど遅くなった。
 * 開発サーバーを別のポートで立てる。@playwright/test の版は、入っている Chromium に合わせて固定している。
 */
export default defineConfig({
  testDir: ".",
  // 基準の画像は CI のイメージで撮った1組だけを、グループのディレクトリによらず e2e/__screenshots__/ci に置く（設定ファイルからの相対）。
  // ブラウザの版とフォントで画素が変わるので、比べるのは CI だけ。手元では画面を出すところまでを流し、画像は比べない
  snapshotPathTemplate: "__screenshots__/ci/{arg}{ext}",
  ignoreSnapshots: !CI,
  // テストはどれも自分の局面（偽のサーバー）か自分のルーム（本物）を使うので、ファイルの中でも並べて流せる。
  // 端末のコア数だけ並べる（4コアで、前からあった36のテストが 50秒 → 31秒。`--workers` で変えられる）
  fullyParallel: true,
  workers: "100%",
  // CI では test.only を残したまま通さない。やり直しはしない（揺れるテストは揺れたまま見えるようにする）
  forbidOnly: CI,
  retries: 0,
  reporter: CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  // CI では、開発サーバーが最初の画面のモジュールを変換し終えるまでに 5秒を超えることがある（最初に流れた 2つのテストだけが
  // 「ルームを確かめています…」のまま落ちた）。待つ上限だけを延ばす。通るテストは延びない
  expect: {
    timeout: CI ? 20_000 : 5000,
    toHaveScreenshot: { maxDiffPixelRatio: 0.002, animations: "disabled", caret: "hide" },
  },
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
  webServer: {
    // 手元で開発サーバーを動かしたままでも流せるよう、Vite+ の「1つのプロジェクトに開発サーバーは1つ」の確かめを外す
    command: `vp dev --host 127.0.0.1 --port ${PORT} --strictPort --bypass-lock`,
    cwd: path.resolve(import.meta.dirname, ".."),
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
