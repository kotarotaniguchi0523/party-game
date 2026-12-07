import { bindings, defineConfig, exports } from "cf/config";

/**
 * Cloudflare Workers 設定（Workers Free プラン前提）。
 *
 * 環境は `--mode` で切り替える。
 *   指定なし         = 本番（Worker 名: party-game）
 *   --mode staging   = 検証（Worker 名: party-game-staging）
 */
const modes = {
  production: {
    name: "party-game",
    logLevel: "info",
    rateLimitNamespace: "1001",
    reportLimitNamespace: "1003",
    reportDetailLimitNamespace: "1005",
    telemetryDataset: "party_game_telemetry",
  },
  staging: {
    name: "party-game-staging",
    logLevel: "debug",
    rateLimitNamespace: "1002",
    reportLimitNamespace: "1004",
    reportDetailLimitNamespace: "1006",
    telemetryDataset: "party_game_telemetry_staging",
  },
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
        // 画面からのエラーの知らせ（/reports）の連打対策。接続元の IP ごとに、知らせ 1 件ずつ数える。超えた分は数えも書きもしない。
        // 会場の Wi-Fi では 100 人が 1 つの IP に見えるので、1 人あたり 1 分に 2 件まで（100 × 2 = 200）。
        // ふつうは 1 日の点の無料枠（Analytics Engine は 1 日 100,000 点、1 分あたりならし 約 69 点）に遠く届かない。
        // 1 つの IP が 1 日じゅう上限で送り続けると 200 × 1,440 = 288,000 点になり枠を超えるが、
        // 無料プランでは超えた点が捨てられるだけで、払いは起きない
        REPORT_RATE_LIMITER: bindings.rateLimit({
          namespace: mode.reportLimitNamespace,
          simple: { limit: 200, period: 60 },
        }),
        // 知らせの中身（文、スタック、端末の名前）を Workers Logs に書く数の上限。指紋（同じ原因）ごとに 1 分 3 行まで。
        // 100 台が同じエラーを出しても、Logs には 1 分 3 行（1 行 およそ 5 KB で 1 日 約 21 MB）で、数は Analytics Engine で全部数える。
        // Logs の無料枠（アカウント全体で 1 日 0.5 GB）を、ほかのログ（リクエスト、ルーム）に残す。
        // 指紋を変えながら送り続ける送り主は、IP の上限（1 分 200 行、およそ 1 MB）まで書けてしまう。それが 1 日続くと枠を超えるが、
        // 超えた分のログが捨てられるだけで、払いは起きない
        REPORT_DETAIL_LIMITER: bindings.rateLimit({
          namespace: mode.reportDetailLimitNamespace,
          simple: { limit: 3, period: 60 },
        }),
        // 画面の知らせとルームへの接続を 1 件 1 点で数える（src/server/telemetry.server.ts に点の形）。無料プランで使える
        TELEMETRY: bindings.analyticsEngineDataset({ name: mode.telemetryDataset }),
        ASSETS: bindings.assets(),
        // サーバー関数と WebSocket からルームへ届く口。WebSocket の URL はこの名前から決まる（ROOM → /parties/room/{部屋番号}）
        ROOM: bindings.durableObject({ worker: mode.name, exportName: "Room" }),
      },
    },
  };
});
