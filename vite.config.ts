import { cloudflare } from "@cloudflare/vite-plugin";
import { execFileSync } from "node:child_process";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { lint } from "./lint/config.ts";
import { datasetsPlugin } from "./scripts/datasets-plugin.ts";

/** JS と TS（型、knip、React Doctor が見るもの）。 */
const SCRIPTS = "*.{ts,tsx,mts,cts,js,mjs,cjs}";

/**
 * 端末のビルドの ID（知らせの `build`）。Workers Builds のコミット、GitHub Actions のコミット、手元の Git の HEAD の順に読み、
 * どれもなければ dev。12 文字に切る（CI で上げる source map の名前と合わせる）。
 */
function buildId(): string {
  // 空の値（設定されていても中身がない）は、ないものとして次を読む
  const sha = [process.env.WORKERS_CI_COMMIT_SHA, process.env.GITHUB_SHA, gitHead()].find(Boolean) ?? "dev";
  return sha.slice(0, 12);
}

function gitHead(): string {
  try {
    return execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { encoding: "utf8", stdio: "pipe" }).trim();
  } catch {
    return "";
  }
}

export default defineConfig({
  plugins: [
    // 検査を通ったデータセットを virtual:datasets として Worker に埋め込む（画面からは読まない）
    datasetsPlugin(),
    // Worker の設定は cloudflare.config.ts から読む。Start のサーバー側（ssr）を Worker の中で動かす
    cloudflare({ viteEnvironment: { name: "ssr" } }),
    // 経路（router）やサーバー関数（serverFns）の設定を足すときは、vitest.config.ts の worker の層の tanstackStart() にも足す
    tanstackStart({
      prerender: { enabled: true },
      // 最初の画面の CSS（app.css）は HTML に埋め、CSS のファイルを待たずに描く（埋めたあとの画面の移動は CSS のファイルを読む）
      server: { build: { inlineCss: true } },
      // *.server.ts のほかに、Worker でしか使わないモジュールも画面から読めないようにする
      importProtection: { client: { specifiers: ["cloudflare:workers", "virtual:datasets", "partyserver"] } },
    }),
    // React Compiler の Oxc 版（oxc-transform-react）で、部品とフックを自動でメモ化する（https://oxc.rs/blog/2026-08-18-react-compiler-support）。
    // TS と JSX と Fast Refresh も同じ1回の変換で済む。React Compiler と Fast Refresh は端末側だけ。
    // 最適化を見送った部品は build の出力に出す（logDiagnostics。import() を部品の中に書くと見送られるので、外の関数にする）
    viteReact({ compiler: { logDiagnostics: true } }),
  ],
  // 絵（src/assets）は小さくても data: URL にして CSS や JS に埋め込まない。CSS と PixiJS が同じファイルを指し、差し替えも絵だけで済むように
  build: { assetsInlineLimit: (file) => (file.includes("/src/assets/") ? false : undefined) },
  environments: {
    client: {
      // 端末の知らせに添えるビルドの ID（src/client/build-id.d.ts）。端末のビルドにだけ埋める
      define: { CLIENT_BUILD_ID: JSON.stringify(buildId()) },
      // source map は SOURCEMAP=1 のときだけ、JS から指さない形（hidden）で作る（CI が成果物にだけ上げ、本番には置かない）。
      // 作っても JS の中身と名前（ハッシュ）は変わらないので、CI の source map がデプロイした JS に合う
      build: {
        sourcemap: process.env.SOURCEMAP === "1" ? "hidden" : false,
        // BUILD_REPORT=1 のときだけ、Rolldown の build report（https://rolldown.rs/in-depth/build-report）を
        // node_modules/.rolldown/report/ に書く。チャンクと依存の大きさ、最初に読む JS の内訳を見るため。ふだんは書かない
        rolldownOptions: process.env.BUILD_REPORT === "1" ? { devtools: { mode: "report" } } : {},
      },
    },
  },
  // 演出で初めて import() したときに開発サーバーが依存を作り直してページを読み込み直さないよう、先に用意しておく
  optimizeDeps: { include: ["pixi.js"] },
  // コミットのフック（.vite-hooks/pre-commit の `vp staged`）が、stage したファイルに合う段だけを上から1つずつ流す
  // （飛ばさない。落ちたら直す）。関数の段はファイルを受け取らず、全体を見る
  staged: {
    // 書式と lint（oxfmt、oxlint）。stage したファイルだけを見て、直せるものは直して stage し直す
    "*": "vp check --fix",
    // 型（tsrs）。1つのファイルの変更でほかのファイルが壊れることがあるので、全体を見る
    [`{${SCRIPTS},tsconfig.json,package.json}`]: () => "vp check --no-fmt --no-lint",
    // 使っていないファイル、export、依存（設定は knip.jsonc）。CI では流さず、ここだけで見る
    [`{${SCRIPTS},package.json,knip.jsonc,pnpm-workspace.yaml}`]: () => "knip --no-progress",
    // React Doctor は stage したファイルの分だけ（全体は CI で見る。外へは何も送らない）
    [`{${SCRIPTS},doctor.config.jsonc}`]: () => "pnpm run --silent doctor --staged",
    // GitHub Actions のワークフローと composite action（jactionlint。mise.toml で入れる）。
    // 規則は .github/jactionlint.yaml（いちばん厳しい組）。CI と同じく、知らせ（warn、info）でも止める（--strict-exit）。
    // GitHub に問い合わせる検査は CI だけで流す
    // stage したファイルは渡さず、リポジトリ全体を見る（設定のファイルをワークフローとして読ませない）
    ".github/**/*.{yml,yaml}": () => "jactionlint --strict-exit --format gcc",
    // stage した差分の壊し方だけ（作り置きの .mutator/ を使う）。45 秒で新しい壊し方を始めるのをやめ、残りは次に回す
    // （プッシュのときに流す）。生き残りが出たら止める（mutator.accepted.json で受け入れたものは数えない）
    "{src/**/*.ts,test/**/*.ts,mutator.config.json,mutator.accepted.json}": () =>
      "mutator --since HEAD --time-budget 45 --fail-on-survived",
  },
  fmt: {
    printWidth: 120,
    // 生成物（ルート表、Workers KV から取ってくるデータ）と、外の資料から写した文書は整えない
    ignorePatterns: ["src/routeTree.gen.ts", "src/data/**", ".spec/**", "docs/requirements.md", ".claude/**"],
  },
  lint,
});
