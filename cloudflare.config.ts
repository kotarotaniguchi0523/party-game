import { bindings, defineConfig, exports } from "cf/config";

/**
 * Cloudflare Workers 設定（Workers Free プラン前提）。
 *
 * 環境は `--mode` で切り替える。
 *   指定なし         = 本番（Worker 名: party-game）
 *   --mode staging   = 検証（Worker 名: party-game-staging）
 */
const modes = {
  production: { name: "party-game", logLevel: "info", rateLimitNamespace: "1001", reportLimitNamespace: "1003" },
  staging: { name: "party-game-staging", logLevel: "debug", rateLimitNamespace: "1002", reportLimitNamespace: "1004" },
} as const;

export default defineConfig((ctx) => {
  const environment = ctx.mode === "staging" ? "staging" : "production";
  const mode = modes[environment];

  return {
    worker: {
      name: mode.name,
      // 2026-08-04 以降は nodejs_compat が既定で有効なのでフラグ指定は不要
      compatibilityDate: "2026-12-01",
      // 外側の入口。/parties/* の WebSocket をルームへつなぎ、残りを TanStack Start に渡す
      entrypoint: "src/server.ts",

      // 公開先。独自ドメイン（Cloudflare 上のゾーン）を持つまでは workers.dev を使う
      workersDev: true,
      // バージョンごとの公開 URL は無効（公開面を最小にする）
      previewUrls: false,

      // オブザーバビリティ（無料枠: アカウント全体で 1 日 0.5 GB 取り込み・7 日保持。超過分は課金されず破棄）
      observability: {
        enabled: true,
        headSamplingRate: 1,
        // ルームコードなどが URL クエリに載ってもログに残さない
        redactQueryString: true,
        logs: { enabled: true, headSamplingRate: 1, invocationLogs: true, persist: true },
        traces: { enabled: true, headSamplingRate: 1, persist: true },
        // 未処理例外・5xx・console.error を自動でグルーピング（オープンベータ中は無料）
        issues: { enabled: true },
      },

      // 静的アセット（事前生成した HTML、JS・CSS、public/）は cf build の出力から自動で載る。
      // アセットへのリクエストは無料・無制限で Worker を起動しない。合うファイルがないとき
      // （サーバー関数、/room/*、/parties/*）だけ Worker が動く

      // ルームの Durable Object。無料プランは SQLite を使うものだけ作れる
      exports: {
        Room: exports.durableObject({ storage: "sqlite" }),
      },

      // 機密でない設定値とバインディング。機密値は `cf workers secrets` で登録し、ここには書かない
      env: {
        ENVIRONMENT: bindings.text(environment),
        LOG_LEVEL: bindings.text(mode.logLevel),
        // ログにデプロイ中のバージョン ID を載せる
        CF_VERSION_METADATA: bindings.versionMetadata(),
        // サーバー関数の連打対策（ロケーション単位の概算）。ルームを作るたびに Durable Object を使うので無料枠を守る
        API_RATE_LIMITER: bindings.rateLimit({
          namespace: mode.rateLimitNamespace,
          simple: { limit: 600, period: 60 },
        }),
        // 画面からのエラーの知らせ（/reports）の連打対策。知らせ 1 件ごとに数え、ログの無料枠（1 日 0.5 GB）を守る
        REPORT_RATE_LIMITER: bindings.rateLimit({
          namespace: mode.reportLimitNamespace,
          simple: { limit: 10, period: 60 },
        }),
        ASSETS: bindings.assets(),
        // サーバー関数と WebSocket からルームへ届く口。WebSocket の URL はこの名前から決まる（ROOM → /parties/room/{部屋番号}）
        ROOM: bindings.durableObject({ worker: mode.name, exportName: "Room" }),
      },
    },
  };
});
