# Cloudflare Workers 設定と運用（無料プラン）

Workers Free プランの範囲だけで動かす前提の設定です。操作には Cloudflare CLI（`cf`）を使い、設定は `cloudflare.config.ts` に書きます（`wrangler.jsonc` は使いません）。数値は 2026-12-04 時点の公式ドキュメントによります。

## 構成

| 項目          | 本番                                            | 検証                                                        |
| ------------- | ----------------------------------------------- | ----------------------------------------------------------- |
| Worker 名     | `party-game`                                    | `party-game-staging`（初回 `vp run deploy:staging` で作成） |
| URL           | `https://party-game.<サブドメイン>.workers.dev` | `https://party-game-staging.<サブドメイン>.workers.dev`     |
| `ENVIRONMENT` | `production`                                    | `staging`                                                   |
| `LOG_LEVEL`   | `info`                                          | `debug`                                                     |

- Worker は 1 つです。入口の `src/server.ts` が `/parties/*`（ルームの WebSocket）をルームの Durable Object へつなぎ、残り（画面とサーバー関数）を TanStack Start に渡します。
- ビルドは `cf build`（中で `vp build`）です。`@cloudflare/vite-plugin` が `cloudflare.config.ts` を直接読み、`.cloudflare/output/` に Worker と静的ファイルを書き出します。`cf deploy` はこれを上げます。Wrangler の設定ファイルは使いません。
- 事前生成した HTML、JS・CSS、`public/` の静的ファイルは Worker を起動せずに配信されます（無料・無制限）。見出しは `public/_headers` で付け、名前にハッシュが付く `/assets/*` は 1 年キャッシュさせます。
- バージョンごとの URL（`previewUrls`）は無効にしています。
- 環境は `--mode` で切り替えます。指定なしが本番、`--mode staging` が検証です。ただし `cf build` / `cf deploy` は TanStack Start の構成に `--mode` を渡せない（「does not currently support `--mode`」で止まる）ので、検証環境は `vp build --mode staging` でビルドしてから `cf deploy --prebuilt --mode staging` で上げます（`vp run deploy:staging` がこの 2 つを続けて行う）。
- Worker のソースマップは `cf deploy` がビルドの出力から自動で上げます。

## オブザーバビリティ

`cloudflare.config.ts` の `observability` で、ログ・トレース・Issues をすべて有効にしています。

| 機能                               | 見る場所                                              | 無料枠                                                              |
| ---------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------- |
| Workers Logs                       | ダッシュボード > Workers > party-game > Observability | ログ・トレース・Issues の合計でアカウント全体 1 日 0.5 GB、7 日保持 |
| Traces                             | 同上（Traces タブ）                                   | 同上の枠を共有                                                      |
| Issues（エラーの自動グルーピング） | 同上（Issues タブ）                                   | オープンベータ中は無料                                              |
| リアルタイムログ                   | `vp run tail`（`cf observability tail`）              | 無料。Workers Logs が有効な Worker で使える                         |
| メトリクス                         | ダッシュボード > Workers > party-game > Metrics       | 無料                                                                |

- 1 日 0.5 GB を超えると、その日（UTC 0 時まで）の新しいログは**課金されずに破棄**されます。足りなくなったら `headSamplingRate` を下げてください。
- ソースマップをアップロードするので、スタックトレースは TypeScript の行番号で表示されます。
- URL のクエリ文字列はログに残しません（`redactQueryString`）。
- 新しいエラーを検知すると、Cloudflare の通知（Real-Time Issue）がアカウントのメールアドレスに届きます。

### ログの書き方

画面とサーバー関数には `src/start.ts` の共通のミドルウェアがかかり、1 リクエスト 1 行のログ（メソッド、パス、状態、かかった時間）を書きます。サーバー関数の中では、ミドルウェアが context に入れたロガーを使います。JSON で出力されるので、ダッシュボードで `requestId` や `room` で絞り込めます。

```ts
.handler(async ({ data, context }) => {
  context.log.info("room created", { room: code });
  context.log.error("failed to save score", error, { room: code });
})
```

- リクエスト ID は Cloudflare の Ray ID（`cf-ray`）で、応答の `x-request-id` にも付きます。手元の開発では UUID です。問い合わせを受けたら、この ID でログを検索します。
- ルームの Durable Object（`src/server/room.server.ts`）も `makeLog`（`src/server/log.server.ts`）で同じ項目のロガーを作ります。ログを書くのは 2 か所だけです。参加証が合わないかルームがない WebSocket の接続を断ったとき（`warn` の `room connection refused`。`requestId` は接続のリクエストの `cf-ray`、項目は `room` と `reason`。参加証は書かない）と、使われなくなったルームを同じ部屋番号で作り直したとき（`info` の `room replaced`、項目は `room` と前のルームの `phase`）です。サーバー関数から呼ぶ RPC（`create`、`peek`、`join`）には `requestId` を渡していないので、`room replaced` の `requestId` はその場で作った UUID です。サーバー関数のログ（`room created`、`room join`）とは `room` で突き合わせます。
- `error` は Issues に載ります。利用者の操作ミス（4xx）は `warn` にして、Issues を埋めないようにします。
- パスだけを書き、クエリ（GET のサーバー関数の `?payload=`）は書きません。個人情報、参加証、機密値もログに入れないでください。

## エラーハンドリングと守り

- サーバー関数の中の例外は、TanStack Start が 500 の応答に変えます。共通のミドルウェアは状態の番号でログの重さを決めます（5xx は `error`、4xx は `warn`）。
- サーバー関数の POST は、`Content-Length` が 16KB を超えるかないときに 413、連打（`API_RATE_LIMITER`、接続元の IP ごとに 60 秒 600 回。会場の Wi-Fi では全員が同じ IP になるので多めにしてあります）は 429 で、中身を読む前に止めます。連打対策のバインディングが落ちているときは止めずに通します。
- サーバー関数は `createCsrfMiddleware` で自分のサイトの画面からの呼び出しだけを通します（違えば 403）。
- WebSocket（`/parties/room/{部屋番号}`）は、Origin が自分のサイトでない接続を 403 で断ります。WebSocket でないリクエストはルームを起こさずに 404 にします。

コードで受けられないエラー（Cloudflare がエラーページを返すもの）:

| コード | 原因                                                                       | 対策                                                               |
| ------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| 1027   | 1 日 10 万リクエストの無料枠を超えた（UTC 0 時 = 日本時間 9 時にリセット） | 静的ファイルは Worker を通さない。サーバー関数はレート制限をかける |
| 1102   | CPU 時間（無料は 1 リクエスト 10 ms）かメモリ（128 MB）の超過              | 重い計算をしない。大きな JSON を何度も parse しない                |
| 1101   | Worker が例外を投げたまま終わった                                          | 画面とサーバー関数は Start が 500 に変えるので通常は起きない       |

## 無料枠の上限（このリポジトリに関係するもの）

| 対象                           | 無料枠                                          |
| ------------------------------ | ----------------------------------------------- |
| Worker のリクエスト            | 10 万/日（静的アセットは数えない）              |
| CPU 時間                       | 10 ms/リクエスト                                |
| サブリクエスト                 | 50/リクエスト                                   |
| Worker 数                      | 100（環境ごとに 1 つ使う）                      |
| Cron Triggers                  | アカウントで 5 つ                               |
| Durable Objects（SQLite のみ） | 10 万リクエスト/日、13,000 GB-s/日、5 GB        |
| KV                             | 読み取り 10 万/日、書き込み 1,000/日、1 GB      |
| D1                             | 読み取り 500 万行/日、書き込み 10 万行/日、5 GB |
| Queues                         | 1 万オペレーション/日                           |
| Workers Builds                 | 3,000 分/月、同時 1 ビルド                      |

上限を超えると、その種類の操作が UTC 0 時までエラーになります。課金はされません。

### ルーム（Durable Object）

無料プランで使えるのは SQLite バックエンドの Durable Objects だけです。ルームは `cloudflare.config.ts` の `exports`（`Room: exports.durableObject({ storage: "sqlite" })`）で宣言し、バインディング `ROOM` で使います。

- WebSocket の URL はバインディング名から決まります（PartyServer の `routePartykitRequest` が `ROOM` を `room` にする）。クライアントは `new PartySocket({ party: "room", room: 部屋番号 })` でつなぎ、実際の URL は `/parties/room/{部屋番号}?_pk={接続 ID}` になります。バインディング名を変えると URL も変わります。接続 ID は端末が決められるので、本人あてのメッセージの送り先は接続 ID ではなく、確かめた参加証で選びます。
- ルームは PartyServer の `Server` を継承し、`static options = { hibernate: true }` で Hibernation API を使います。待っている間は稼働時間（GB-s）を消費しません。端末が 15 秒ごとに送る `ping` には `setWebSocketAutoResponse` でランタイムが `pong` を返すので、ルームは起きません。
- 受信メッセージは 20 通で 1 リクエストとして数えられます。
- ランタイム更新で接続が切れることがあるので、クライアントは再接続に対応させます（切れたときのほか、スリープから戻ったときとネットワークが戻ったときにもつなぎ直します）。
- ルームは作ったときのデータセットを自分のストレージ（キー `data`）に置き、それを使い続けます。新しいデータを入れてデプロイしても、動いているルームは変わらず、その後に作ったルームから新しいデータを使います。

## 機密値と環境変数

- 機密でない値は `cloudflare.config.ts` の `env` に `bindings.text()` で書きます。環境ごとの違いは同じファイルの `modes` にまとめています。
- 機密値は `cf workers secrets` のコマンドで Worker に登録します（引数は `npx cf workers secrets update --help` で確認）。ローカルは `.dev.vars`（`.dev.vars.example` をコピー、コミットしない）。
- 機密値と同じ名前を `env` に書くと上書きされるので、名前を重ねないでください。

## デプロイ

`main` は Cloudflare の GitHub 連携（Workers Builds）が本番へデプロイします。連携の設定は、ビルドのコマンドを `pnpm install --frozen-lockfile && pnpm exec vp run build`、デプロイのコマンドを `pnpm exec cf deploy --prebuilt` にします（Node は `.node-version` の 24、pnpm は `packageManager` の 12.26 を使う）。GitHub Actions（`.github/workflows/ci.yml`）は検査とビルド、`cf deploy --dry-run` だけをし、Cloudflare へは何も送りません。検証環境へは手元から `vp run deploy:staging` で出します。

注意: ダッシュボードだけで変えた設定（オブザーバビリティ、workers.dev の有効・無効など）は、次の `cf deploy` で `cloudflare.config.ts` の内容に戻ります。設定は必ずこのファイルで変えてください。

## 有料プラン（Workers Paid、月 5 ドル〜）でないとできないこと

- Tail Workers、Workers Logpush（ログを外部ストレージへ継続的に送る）
- ログの取り込み量の追加（無料は 1 日 0.5 GB で打ち切り）
- CPU 時間の引き上げ（無料は 10 ms 固定）
- 1 日 10 万リクエストを超える利用、サブリクエスト 50 超
- キー・バリュー型バックエンドの Durable Objects
- PagerDuty への通知（Business 以上）

独自ドメイン（Custom Domain）、WAF のカスタムルール、ゾーンのレート制限ルールは、料金ではなく「Cloudflare に自分のドメイン（ゾーン）を置いていること」が条件です。
