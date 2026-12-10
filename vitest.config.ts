import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import { defineConfig } from "vite-plus";
import { datasetsPlugin } from "./scripts/datasets-plugin.ts";

// vite.config.ts（Start と Cloudflare のビルド用プラグイン）は読まず、テストは 2 つの層に分けて流す
export default defineConfig({
  test: {
    projects: [
      {
        // ゲームのルールや計算、端末の状態、オラクル（test/oracles）。Workers に依存しないので Node だけで速く回す。
        // Start の API（サーバー関数、経路）を使うモジュールは読まないので、Start のプラグインは要らない
        test: {
          name: "node",
          include: ["test/*.test.ts", "test/meta/**/*.test.ts", "test/model/**/*.test.ts", "test/oracles/**/*.test.ts"],
          environment: "node",
        },
      },
      {
        // WebSocket の振り分けとルームの Durable Object。cloudflare.config.ts のバインディングで workerd の中で動かす
        plugins: [
          datasetsPlugin(),
          cloudflareTest({ config: "./cloudflare.config.ts", main: "./test/worker/entry.ts" }),
          // 経路の表（test/worker/router.test.ts）が読む経路とサーバー関数を、アプリのサーバー側と同じに変換する。
          // ただしサーバー関数の URL の頭（process.env.TSS_SERVER_FN_BASE）は workerd に渡らず undefined になるので、URL は確かめられない。
          // vite.config.ts の設定は渡さない（importProtection は画面側だけ、prerender はビルドだけに効き、サーバー側の変換は変わらない）。
          // 経路（router）やサーバー関数（serverFns）の設定を vite.config.ts に足すときは、ここにも同じものを渡す。
          // Vitest を既定の mode（test）で動かす限り、開発サーバーもビルドも動かさない（Start の Testing の手引き。試験段階）。
          // 経路の表（コミットしてある src/routeTree.gen.ts）は起動のときに1回だけ書き直し、見張っている間は書き直さないので、
          // 経路のファイルを足したり動かしたりしたら Vitest を起動し直す
          tanstackStart(),
        ],
        test: { name: "worker", include: ["test/worker/**/*.test.ts"] },
      },
    ],
  },
});
