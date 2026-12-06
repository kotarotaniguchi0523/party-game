# party-game

懇親会用の水ダウで見られた歌のやつができる

Cloudflare Workers（無料プラン）で動かします。画面とサーバー関数は TanStack Start、ルームは Durable Object（PartyServer）で、1 つの Worker にまとめています。操作は Vite+（`vp`）と Cloudflare CLI（`cf`）で行います。設定の考え方・無料枠の上限・運用手順は [docs/cloudflare.md](docs/cloudflare.md) にまとめています。

## 開発

Node 24（`.node-version`）と pnpm 12.26（`packageManager`）を使います。

```sh
pnpm install
vp dev                       # ローカルで起動（http://localhost:5173、Worker は workerd の中で動く）
vp check                     # 書式・lint・型（先に一度 `vp run types` で Worker の型を作る）
vp test                      # Node の単体テストと、workerd の中の Worker のテスト
pnpm knip                    # 使っていないファイル・export・依存を探す（設定は knip.jsonc。CI でも流す）
vp run build                 # 画面と Worker のビルド（事前生成を含む。出力は .cloudflare/output）
vp run check-data <JSON>...  # データセットを上げる前の検査
```

## デプロイ

`main` に入ると Cloudflare の GitHub 連携（Workers Builds）が本番（`party-game`）へデプロイします。手元から出すときは次のとおりです。

```sh
pnpm exec cf deploy --dry-run   # 何が出るかだけ確かめる（Cloudflare へは送らない）
vp run deploy                   # 本番へデプロイ
vp run deploy:staging           # 検証（party-game-staging）へデプロイ
vp run tail                     # 本番のログをリアルタイムで見る
```
