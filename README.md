# party-game

懇親会用の水ダウで見られた歌のやつができる

Cloudflare Workers（無料プラン）で動かします。操作には Cloudflare CLI（`cf`）を使います。設定の考え方・無料枠の上限・運用手順は [docs/cloudflare.md](docs/cloudflare.md) にまとめています。

## 開発

```sh
npm install
npm run dev        # ローカルで起動（http://localhost:8787）
npm run check      # 型チェック + テスト + デプロイ用バンドルの確認
```

## デプロイ

`main` に入ると GitHub Actions が本番（`party-game`）へデプロイします。
事前にリポジトリの Secrets へ `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` を登録してください（手順は docs 参照）。

```sh
npm run deploy           # 本番へ手元からデプロイ
npm run deploy:staging   # 検証（party-game-staging）へデプロイ
npm run tail             # 本番のログをリアルタイムで見る
```
