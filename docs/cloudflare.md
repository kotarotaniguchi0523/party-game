# Cloudflare Workers 設定と運用（無料プラン）

Workers Free プランの範囲だけで動かす前提の設定です。操作には Cloudflare CLI（`cf`）を使い、設定は `cloudflare.config.ts` に書きます（`wrangler.jsonc` は使いません）。数値は 2026-12-04 時点の公式ドキュメントによります。

## 構成

| 項目 | 本番 | 検証 |
| --- | --- | --- |
| Worker 名 | `party-game` | `party-game-staging`（初回 `npm run deploy:staging` で作成） |
| URL | `https://party-game.<サブドメイン>.workers.dev` | `https://party-game-staging.<サブドメイン>.workers.dev` |
| `ENVIRONMENT` | `production` | `staging` |
| `LOG_LEVEL` | `info` | `debug` |

- `public/` の静的ファイルは Worker を起動せずに配信されます（無料・無制限）。Worker が動くのは `/api/*` だけです。
- バージョンごとの URL（`previewUrls`）は無効にしています。
- 環境は `--mode` で切り替えます。指定なしが本番、`--mode staging` が検証です。
- `wrangler.config.ts` は、`cf` が内部で使うバンドラー向けの設定（ソースマップと静的ファイルの場所）だけを持ちます。

## オブザーバビリティ

`cloudflare.config.ts` の `observability` で、ログ・トレース・Issues をすべて有効にしています。

| 機能 | 見る場所 | 無料枠 |
| --- | --- | --- |
| Workers Logs | ダッシュボード > Workers > party-game > Observability | ログ・トレース・Issues の合計でアカウント全体 1 日 0.5 GB、7 日保持 |
| Traces | 同上（Traces タブ） | 同上の枠を共有 |
| Issues（エラーの自動グルーピング） | 同上（Issues タブ） | オープンベータ中は無料 |
| リアルタイムログ | `npm run tail`（`cf observability tail`） | 無料。Workers Logs が有効な Worker で使える |
| メトリクス | ダッシュボード > Workers > party-game > Metrics | 無料 |

- 1 日 0.5 GB を超えると、その日（UTC 0 時まで）の新しいログは**課金されずに破棄**されます。足りなくなったら `headSamplingRate` を下げてください。
- ソースマップをアップロードするので、スタックトレースは TypeScript の行番号で表示されます。
- URL のクエリ文字列はログに残しません（`redactQueryString`）。
- 新しいエラーを検知すると、Cloudflare の通知（Real-Time Issue）がアカウントのメールアドレスに届きます。

### ログの書き方

`c.get("log")` のロガーを使います。JSON で出力されるので、ダッシュボードで `requestId` や `code` で絞り込めます。

```ts
const log = c.get("log");
log.info("room created", { roomId });
log.error("failed to save score", error, { roomId });
```

- `error` は Issues に載ります。利用者の操作ミス（4xx）は `warn` にして、Issues を埋めないようにします。
- 個人情報や機密値はログに入れないでください。
- ブラウザ側のエラーは `public/error-reporter.js` が `/api/client-errors` に送り、`message: "client error"` の `warn` ログとして残ります。

## エラーハンドリング

- 想定内のエラーは `AppError`（`src/lib/errors.ts`）を throw します。`status` と `code` がそのまま JSON で返ります。
- 想定外の例外は `src/index.ts` の `onError` が受け、スタックをログに残したうえで、詳細を隠した 500 を返します。
- すべてのレスポンスに `x-request-id`（Cloudflare の Ray ID）が付き、エラー JSON にも `requestId` が入ります。問い合わせを受けたら、この ID でログを検索します。

```json
{ "error": { "code": "internal_error", "message": "サーバーでエラーが起きました。…", "requestId": "8f…-NRT" } }
```

コードで受けられないエラー（Cloudflare がエラーページを返すもの）:

| コード | 原因 | 対策 |
| --- | --- | --- |
| 1027 | 1 日 10 万リクエストの無料枠を超えた（UTC 0 時 = 日本時間 9 時にリセット） | 静的ファイルは Worker を通さない。API はレート制限をかける |
| 1102 | CPU 時間（無料は 1 リクエスト 10 ms）かメモリ（128 MB）の超過 | 重い計算をしない。大きな JSON を何度も parse しない |
| 1101 | Worker が例外を投げたまま終わった | `onError` で受けているので通常は起きない |

## 無料枠の上限（このリポジトリに関係するもの）

| 対象 | 無料枠 |
| --- | --- |
| Worker のリクエスト | 10 万/日（静的アセットは数えない） |
| CPU 時間 | 10 ms/リクエスト |
| サブリクエスト | 50/リクエスト |
| Worker 数 | 100（環境ごとに 1 つ使う） |
| Cron Triggers | アカウントで 5 つ |
| Durable Objects（SQLite のみ） | 10 万リクエスト/日、13,000 GB-s/日、5 GB |
| KV | 読み取り 10 万/日、書き込み 1,000/日、1 GB |
| D1 | 読み取り 500 万行/日、書き込み 10 万行/日、5 GB |
| Queues | 1 万オペレーション/日 |
| Workers Builds | 3,000 分/月、同時 1 ビルド |

上限を超えると、その種類の操作が UTC 0 時までエラーになります。課金はされません。

### ルームやリアルタイム通信を足すとき

無料プランで使えるのは SQLite バックエンドの Durable Objects だけです。`cloudflare.config.ts` の `worker` に、クラスの宣言（`exports`）とバインディング（`env`）を足します。書き方は `cf/config` の型補完と公式ドキュメント（Durable Objects）で確認してください。ストレージは必ず SQLite を指定します。

- WebSocket は Hibernation API（`ctx.acceptWebSocket`）を使ってください。通常の `accept()` は接続中ずっと稼働時間（GB-s）を消費します。
- 受信メッセージは 20 通で 1 リクエストとして数えられます。
- ランタイム更新で接続が切れることがあるので、クライアントは再接続に対応させます。

## 機密値と環境変数

- 機密でない値は `cloudflare.config.ts` の `env` に `bindings.text()` で書きます。環境ごとの違いは同じファイルの `modes` にまとめています。
- 機密値は `cf workers secrets` のコマンドで Worker に登録します（引数は `npx cf workers secrets update --help` で確認）。ローカルは `.dev.vars`（`.dev.vars.example` をコピー、コミットしない）。
- 機密値と同じ名前を `env` に書くと上書きされるので、名前を重ねないでください。

## デプロイ（GitHub Actions）

1. Cloudflare ダッシュボード > アカウント API トークン > トークンを作成 > 「Edit Cloudflare Workers」テンプレートで、このアカウントだけに絞って発行する。
2. GitHub リポジトリの Settings > Secrets and variables > Actions に `CLOUDFLARE_API_TOKEN`（上のトークン）と `CLOUDFLARE_ACCOUNT_ID` を登録する。
3. 以後、`main` への push で本番にデプロイされます。検証環境は Actions の「Deploy」を手動実行して `staging` を選びます。

Secrets が未登録のあいだ、Deploy ワークフローは警告を出してスキップします。

注意: ダッシュボードだけで変えた設定（オブザーバビリティ、workers.dev の有効・無効など）は、次の `cf deploy` で `cloudflare.config.ts` の内容に戻ります。設定は必ずこのファイルで変えてください。

## 有料プラン（Workers Paid、月 5 ドル〜）でないとできないこと

- Tail Workers、Workers Logpush（ログを外部ストレージへ継続的に送る）
- ログの取り込み量の追加（無料は 1 日 0.5 GB で打ち切り）
- CPU 時間の引き上げ（無料は 10 ms 固定）
- 1 日 10 万リクエストを超える利用、サブリクエスト 50 超
- キー・バリュー型バックエンドの Durable Objects
- PagerDuty への通知（Business 以上）

独自ドメイン（Custom Domain）、WAF のカスタムルール、ゾーンのレート制限ルールは、料金ではなく「Cloudflare に自分のドメイン（ゾーン）を置いていること」が条件です。
