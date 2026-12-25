# party-game

懇親会用の水ダウで見られた歌のやつができる

Cloudflare Workers（無料プラン）で動かします。画面とサーバー関数は TanStack Start、ルームは Durable Object（PartyServer）で、1 つの Worker にまとめています。操作は Vite+（`vp`）と Cloudflare CLI（`cf`）で行います。

## 開発

Node 24（`.node-version`）と pnpm（`package.json` の `packageManager`）を使います。Git のフックで使う jactionlint は npm にないので mise（`mise.toml`）で入れます。

```sh
mise install          # jactionlint を入れる
pnpm install          # 依存と Git のフック（.vite-hooks/）を入れる
vp dev                # ローカルで起動（http://localhost:5173）
vp check              # 書式・lint・型（先に一度 `vp run types` で Worker の型を作る）
vp test               # Node のテストと、workerd の中の Worker のテスト
pnpm e2e              # 本物のブラウザの e2e（Playwright）
pnpm knip             # 使っていないファイル・export・依存
vp run doctor         # React Doctor
vp run test:mutation  # 変えたところを壊して、テストが落ちるかを見る（mutator）
vp run build          # 画面と Worker のビルド（出力は .cloudflare/output）
```

コミットとプッシュのときに、Vite+ のフックが同じ検査を流します（段は `vite.config.ts` の `staged` と `.vite-hooks/`）。止まったら直してからやり直してください。

## 曲を足す

時刻付きの歌詞（LRC）を `lyrics/` に置き（コミットされません）、盤面を作ります。語、オッズ、当たり外れ、出現の時刻が `src/data/{歌手のID}.json` に入ります。

```sh
pnpm make-board --artist back-number --name "back number" --song suiheisen --title 水平線 --seconds 283 --lrc lyrics/suiheisen.lrc
```

- オッズは自動で決まります。LRC と同じフォルダにあるほかの曲のうち、その語が歌われる曲の割合（出やすさ）から枠を決めるので、曲を置くほど実際の傾向に寄ります。ほかの曲がなければ、`scripts/word-pool.json` の見込みのままです。
- 同じ曲と同じフォルダの中身からは同じ盤面ができます。別の盤面にしたいときは `--seed` に好きな文字を渡します。
- 出てきた語と時刻を見て確かめてから上げてください。「語が足りない」と止まったら、`scripts/word-pool.json` に語を足します。

## デプロイ

`main` に入ると Cloudflare の GitHub 連携（Workers Builds）が本番（`party-game`）へデプロイします。本番は Workers Builds だけで出し、検証は手元から出します。

```sh
pnpm exec cf deploy --dry-run   # 何が出るかだけ確かめる（Cloudflare へは送らない）
vp run deploy:staging           # 検証（party-game-staging）へデプロイ
vp run tail                     # 本番のログをリアルタイムで見る
```

## 依存の更新

依存は Renovate が PR を出して上げます（設定は `.github/renovate.jsonc`）。公開から1日待ち、マイナーとパッチは CI が全部通ると自動でマージされて、そのまま本番へ出ます。メジャーとベータは人がマージします。待っている更新は、Renovate が作る Issue「Dependency Dashboard」で見られます。

## 文書

- [docs/requirements.md](docs/requirements.md): 何を作るか（ルール、画面、例外）。外の文書の写し。
- [docs/screens.md](docs/screens.md): 画面ごとの構成と移り変わり（CI で撮った絵つき）。
- [AGENTS.md](AGENTS.md): エージェント向けの、機械では確かめられない決まり。
