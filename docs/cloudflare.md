# Cloudflare Workers 設定と運用（無料プラン）

Workers Free プランの範囲だけで動かす前提の設定です。操作には Cloudflare CLI（`cf`）を使い、設定は `cloudflare.config.ts` に書きます（`wrangler.jsonc` は使いません）。数値は 2026-12-04 時点の公式ドキュメントによります（Durable Objects の保存の行数は 2026-12-05 に [Durable Objects の料金](https://developers.cloudflare.com/durable-objects/platform/pricing/) で、Workers KV の数値は 2026-12-05 に [KV の上限](https://developers.cloudflare.com/kv/platform/limits/) と [KV の料金](https://developers.cloudflare.com/kv/platform/pricing/) で確かめた）。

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
- ルームの Durable Object（`src/server/room.server.ts`）も `makeLog`（`src/server/log.server.ts`）で同じ項目のロガーを作ります。ログを書くのは次のときだけで、項目は `room`（部屋番号）のほかに下に書いたものだけです。参加証やニックネームは書きません。
  - 参加証が合わないかルームがない WebSocket の接続を断ったとき（`warn` の `room connection refused`、項目 `reason`。`requestId` は接続のリクエストの `cf-ray`）
  - 使われなくなったルームを同じ部屋番号で作り直したとき（`info` の `room replaced`、項目は前のルームの `phase`）
  - 機械の版が違う保存を捨てたとき（`info` の `room discarded`）
  - 局面を保存できなかったとき（`error` の `room save failed`、項目は `error`。書き込みの無料枠を使い切ったときなど。下の「ルーム」）
  - メッセージを送り続ける接続を切ったとき（`warn` の `room flood`。接続ごとに 1 回）
- サーバー関数から呼ぶ RPC（`create`、`peek`、`join`）とアラーム、WebSocket のメッセージには `requestId` を渡していないので、`room connection refused` 以外の `requestId` はその場で作った UUID です。サーバー関数のログ（`room created`、`room join`）とは `room` で突き合わせます。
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
| Durable Objects の保存         | 読み取り 500 万行/日、書き込み 10 万行/日       |
| KV                             | 読み取り 10 万/日、書き込み 1,000/日、1 GB      |
| D1                             | 読み取り 500 万行/日、書き込み 10 万行/日、5 GB |
| Queues                         | 1 万オペレーション/日                           |
| Workers Builds                 | 3,000 分/月、同時 1 ビルド                      |

上限を超えると、その種類の操作が UTC 0 時までエラーになります。課金はされません。

Durable Objects の保存の枠はアカウント全体で数えます（本番と検証の Worker の合計）。キー・バリューの `put()`・`delete()` は 1 回で 1 行の書き込み、`setAlarm()` も 1 回で 1 行です（削除も書き込みに数える）。ルームがどれだけ書くかは下の「ルーム」に書きます。

### ルーム（Durable Object）

無料プランで使えるのは SQLite バックエンドの Durable Objects だけです。ルームは `cloudflare.config.ts` の `exports`（`Room: exports.durableObject({ storage: "sqlite" })`）で宣言し、バインディング `ROOM` で使います。

- WebSocket の URL はバインディング名から決まります（PartyServer の `routePartykitRequest` が `ROOM` を `room` にする）。クライアントは `new PartySocket({ party: "room", room: 部屋番号 })` でつなぎ、実際の URL は `/parties/room/{部屋番号}?_pk={接続 ID}` になります。バインディング名を変えると URL も変わります。接続 ID は端末が決められるので、本人あてのメッセージの送り先は接続 ID ではなく、確かめた参加証で選びます。
- ルームは PartyServer の `Server` を継承し、`static options = { hibernate: true }` で Hibernation API を使います。待っている間は稼働時間（GB-s）を消費しません。端末が 15 秒ごとに送る `ping` には `setWebSocketAutoResponse` でランタイムが `pong` を返すので、ルームは起きません。
- 受信メッセージは 20 通で 1 リクエストとして数えられます。
- ランタイム更新で接続が切れることがあるので、クライアントは再接続に対応させます（切れたときのほか、スリープから戻ったときとネットワークが戻ったときにもつなぎ直します）。
- ルームは作ったときのデータセットを自分のストレージ（キー `data`）に置き、それを使い続けます。新しいデータを入れてデプロイしても、動いているルームは変わらず、その後に作ったルームから新しいデータを使います。

#### 保存の書き込み（1 日 10 万行の枠）

- ルームは局面が変わったときだけ、ルーム全体をキー `room` に 1 行で書きます（`RoomCore.dirty`）。却下した賭け、同じ操作番号の送り直し、古い版番号や今はできない司会者の操作、何も変わらない名前やチームの変更は書きません（何も配らないか、送った端末にだけ返す）。`ping` はルームに届かないので書きません。
- 書くのは、ルームを作る（`data` と `room` で 2 行。PartyServer が最初に名前を 1 行置く）、参加 1 人、受け付けたチップ 1 枚か取り消し 1 回、司会者の操作 1 回、締め切り 1 回ごとに 1 行です。アラームは BETスタートで入れます（1 行）。鳴ったアラームは消えているので、アラームで締めたときは消す分を書きません（締切のあとに届いたメッセージで締めたときは消すので 1 行）。休止から起きたあとの最初の保存では、入れてあるアラームが分からないので入れ直すか消し、1 行増えます。
- 1 曲の決まった分は、曲名の表示、BETスタート、アラーム、締め切り、開示で約 5 行（休止から起きた分を足して 6 行ほど）です。あとはチップの枚数だけ増えます。
- ふつうのゲーム（5 チーム 20 人、10 曲、1 人 1 曲 10 枚）: チップ 20 × 10 × 10 = 2,000 行、1 曲の決まった分 6 × 10 = 60 行、作る・参加・ロビーの操作・最終結果で約 40 行、合わせて約 2,100 行。1 日に約 45 ゲームで枠を使い切ります。
- いちばん大きいゲーム（100 人、15 曲、1 人 1 曲 20 枚）: チップ 100 × 15 × 20 = 30,000 行と、決まった分と参加で約 200 行、合わせて約 30,200 行。1 日に 3 ゲームまでです。
- 枠を使い切ると、その日（UTC 0 時 = 日本時間 9 時まで）は保存がエラーになります。ルームは覚えている状態を保存してある状態に戻し、送った端末にだけ今ある却下の知らせ（賭けは `bet.rejected` の `invalid`、司会者の操作は `admin.rejected` の `invalid`、名前とチームの変更は今の局面）を返して、ほかの端末には何も配りません。保存できなかった操作を誰にも見せないためです。アラームで締められなかったときは投げて、ランタイムにやり直させます（2 秒から間をあけて 6 回まで）。参加（`join`）は投げて、サーバー関数が 500 を返します。`error` の `room save failed` がログと Issues に出ます。

#### 1 つの接続から受けるメッセージの数

- 1 つの接続から受けるメッセージは、1 秒に 20 通ずつ戻り 40 通までためられる枠（トークンバケツ）で数えます。人がいちばん速くタップしても 1 秒に 10 通前後なので、ふつうの遊び方では届きません。`ping` はルームに届かないので数えません。
- 枠を使い切った接続は、壊れた端末か悪意とみて 1008 で閉じ、`warn` の `room flood` を 1 回書きます。端末はつなぎ直し、つないだ接続はまた 40 通から始まります（つなぎ直しは入口の連打対策で数える）。
- 枠は接続の添え書き（`serializeAttachment`）に置くので、休止から起きても続きます。添え書きはストレージではないので、書き込みの枠は使いません。

## 機密値と環境変数

- 機密でない値は `cloudflare.config.ts` の `env` に `bindings.text()` で書きます。環境ごとの違いは同じファイルの `modes` にまとめています。
- 機密値は `cf workers secrets` のコマンドで Worker に登録します（引数は `npx cf workers secrets update --help` で確認）。ローカルは `.dev.vars`（`.dev.vars.example` をコピー、コミットしない）。
- 機密値と同じ名前を `env` に書くと上書きされるので、名前を重ねないでください。

## データセットの置き場所（Workers KV）

歌手ごとのデータセットの JSON は Workers KV に置きます。キーは `datasets/{歌手のID}.json` で、値はその JSON 1 つです。R2 は無料枠の中で使うだけでも支払いの登録（課金のサブスクリプション）が要るので使いません（2026-12-05 決定。経緯は `docs/design-doc.md` の 8 章）。

- 読むのはビルドの前の `pull-data`（`scripts/pull-data.ts`）だけです。Worker は動いているあいだ KV を読まないので、`cloudflare.config.ts` に KV のバインディングはありません。
- `pull-data` は環境変数 `DATASETS_KV` の名前空間から `datasets/` のキーをすべて（一覧はページに分かれるので最後まで）取ってきて、`src/data/` の JSON を置き換えます。全部取れてから置き換えるので、途中で失敗してもいまのファイルが残ります。`datasets/` に 1 つもなければ止まります。
- 名前空間は `cf kv namespaces create --title <名前>` で作り、返ってきた ID を `--namespace-id` と `DATASETS_KV` に使います。本番のアカウントには名前空間 `party-game-datasets`（ID `d573d176ef234e98b7e4572e4fd0ddcd`）を作り、テスト用の `datasets/sample-a.json` と `datasets/sample-b.json` を置いてあります（12/5）。
- キーの `/` はそのまま書きます。cf が URL に入れるときに `%2F` に直すので、自分で直すと別のキーになって見つかりません。
- KV は結果整合です。書いた値はほかの場所から見えるまで 60 秒かそれ以上かかることがあります（[How KV works](https://developers.cloudflare.com/kv/concepts/how-kv-works/)）。上げてすぐにビルドを始めず、少し待ってください。
- 同じキーへの書き込みは 1 秒に 1 回までです。

無料枠（Workers Free、アカウント全体。UTC 0 時にリセット。超えるとその種類の操作がエラーになり、課金はされない）:

| 対象       | 無料枠        |
| ---------- | ------------- |
| 読み取り   | 10 万キー/日  |
| 書き込み   | 1,000 キー/日 |
| 削除       | 1,000 キー/日 |
| 一覧       | 1,000 回/日   |
| 保存       | 1 GB          |
| 値の大きさ | 1 つ 25 MiB   |
| キーの長さ | 512 バイト    |
| 名前空間   | 1,000         |

cf CLI とダッシュボードからの操作も数えます。まとめて消す（`bulk-delete`）ときも、消したキーの数だけ数えます。1 回のビルドで使うのは、一覧 1 回（キーが多ければページの数だけ）と歌手の数だけの読み取りです。

### 上げる、見る、消す

```sh
vp run check-data datasets/artist-a.json   # 上げる前の検査
cf kv keys put datasets/artist-a.json --namespace-id <名前空間の ID> --file datasets/artist-a.json
cf kv keys list --namespace-id <名前空間の ID> --prefix datasets/
cf kv keys get datasets/artist-a.json --namespace-id <名前空間の ID>
cf kv keys delete datasets/artist-a.json --namespace-id <名前空間の ID> --force
DATASETS_KV=<名前空間の ID> vp run pull-data   # KV の中身で src/data を置き換える（ビルドの前）
```

`delete` と `bulk-delete` は確かめを求めるので、`--force` を付けないと止まります。どのコマンドも `--dry-run` で、送るリクエストだけを見られます。

### 試しのデータセット

試しのデータセットは、歌手の ID を `sample-` で始めます（キーは `datasets/sample-*.json`）。リポジトリの `src/data/` にある架空のサンプル 2 つをそのまま上げられます。

```sh
cf kv keys put datasets/sample-a.json --namespace-id <名前空間の ID> --file src/data/sample-a.json
cf kv keys put datasets/sample-b.json --namespace-id <名前空間の ID> --file src/data/sample-b.json
```

試しのデータセットだけを消すときは、まず `sample-` で絞って消すキーを確かめ、そのキーを消します。

```sh
cf kv keys list --namespace-id <名前空間の ID> --prefix datasets/sample-
cf kv keys bulk-delete --namespace-id <名前空間の ID> --body '["datasets/sample-a.json","datasets/sample-b.json"]' --force
```

`bulk-delete` には消すキーの名前の JSON の配列を渡します（1 回 1 万キーまで）。結果の `successful_key_count` が消せた数で、`unsuccessful_keys` に残ったキーはもう一度消します。1 つずつなら `cf kv keys delete datasets/sample-a.json --namespace-id <名前空間の ID> --force` です。

注意: `datasets/` が空になると `pull-data` が止まり、ビルドできません。試しのデータセットは、本物のデータセットを上げてから消してください。

### 手元で試す

KV のコマンドは `--local` を付けると、Cloudflare に送らずに手元の模擬（`.cloudflare/state`、コミットしない）を使います。名前空間をどこかに書いておく必要はなく、`--namespace-id` に好きな名前を渡せば使えます。`pull-data` も、後ろに付けた引数をそのまま cf に渡します。

```sh
cf kv keys put datasets/sample-a.json --namespace-id datasets-local --file src/data/sample-a.json --local
DATASETS_KV=datasets-local node scripts/pull-data.ts --local
```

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
