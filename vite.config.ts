import { cloudflare } from "@cloudflare/vite-plugin";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { datasetsPlugin } from "./scripts/datasets-plugin.ts";

export default defineConfig({
  plugins: [
    // 検査を通ったデータセットを virtual:datasets として Worker に埋め込む（画面からは読まない）
    datasetsPlugin(),
    // Worker の設定は cloudflare.config.ts から読む。Start のサーバー側（ssr）を Worker の中で動かす
    cloudflare({ viteEnvironment: { name: "ssr" } }),
    tanstackStart({
      prerender: { enabled: true },
      // *.server.ts のほかに、Worker でしか使わないモジュールも画面から読めないようにする
      importProtection: { client: { specifiers: ["cloudflare:workers", "virtual:datasets", "partyserver"] } },
    }),
    viteReact(),
  ],
  // 絵（src/assets）は小さくても data: URL にして CSS や JS に埋め込まない。CSS と PixiJS が同じファイルを指し、差し替えも絵だけで済むように
  build: { assetsInlineLimit: (file) => (file.includes("/src/assets/") ? false : undefined) },
  // 演出で初めて import() したときに開発サーバーが依存を作り直してページを読み込み直さないよう、先に用意しておく
  optimizeDeps: { include: ["pixi.js"] },
  fmt: {
    printWidth: 120,
    // 生成物（ルート表、Workers KV から取ってくるデータ）と、外の資料から写した文書は整えない
    ignorePatterns: [
      "src/routeTree.gen.ts",
      "src/data/**",
      ".spec/**",
      "docs/design-doc.md",
      "docs/requirements.md",
      // 外から入れた Skill はそのまま置く
      ".agents/**",
      ".claude/**",
      "skills-lock.json",
    ],
  },
  lint: {
    ignorePatterns: ["src/routeTree.gen.ts", ".agents/**", ".claude/**"],
    options: { typeAware: true, typeCheck: true },
    // 型だけの import には type を付ける（Start はサーバーのコードが画面に混ざるため verbatimModuleSyntax を使わない）
    rules: { "typescript/consistent-type-imports": "error" },
  },
});
