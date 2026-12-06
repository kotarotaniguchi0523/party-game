import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";
import { datasetsPlugin } from "./scripts/datasets-plugin.ts";

// vite.config.ts（Start と Cloudflare のビルド用プラグイン）は読まず、テストは 2 つの層に分けて流す
export default defineConfig({
  test: {
    projects: [
      {
        // ゲームのルールや計算、端末の状態、オラクル（test/oracles）。Workers に依存しないので Node だけで速く回す
        test: {
          name: "node",
          include: ["test/*.test.ts", "test/model/**/*.test.ts", "test/oracles/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        // WebSocket の振り分けとルームの Durable Object。cloudflare.config.ts のバインディングで workerd の中で動かす
        plugins: [
          datasetsPlugin(),
          cloudflareTest({ config: "./cloudflare.config.ts", main: "./test/worker/entry.ts" }),
        ],
        test: { name: "worker", include: ["test/worker/**/*.test.ts"] },
      },
    ],
  },
});
