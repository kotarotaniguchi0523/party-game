import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

// vite.config.ts（Start と Cloudflare のビルド用プラグイン）は読まず、テストは 2 つの層に分けて流す
export default defineConfig({
  test: {
    projects: [
      {
        // ゲームのルールや計算。Workers に依存しないので Node だけで速く回す
        test: {
          name: "unit",
          include: ["test/**/*.test.ts", "src/**/*.test.ts"],
          exclude: ["test/worker/**"],
          environment: "node",
        },
      },
      {
        // Worker の入口と API。cloudflare.config.ts のバインディングで workerd の中で動かす
        plugins: [cloudflareTest({ config: "./cloudflare.config.ts", main: "./test/worker/entry.ts" })],
        test: { name: "worker", include: ["test/worker/**/*.test.ts"] },
      },
    ],
  },
});
