# AGENTS.md

決まりの多くは `vp check`（oxlint）、`vp test`（`test/repo-rules.test.ts` を含む）、コミットのフック（knip、React Doctor、jactionlint、mutator）が止める。止められたら、規則や設定を緩めずにコードを直す。緩めるしかないときは、その行に理由を書き、人に知らせる。ここには機械では確かめられない判断だけを書く。

## 何を正とするか

- 作るもの（ルール、画面、例外）は `docs/requirements.md` が正。要件定義書と食い違うコードや文書は、要件定義書に合わせる。要件定義書そのものは外の文書の写しなので、直さない。
- どう作ったかはコードとテストが正。文書の説明とコードが違ったら、コードを読む。

## お金と本番

- お金がかかる操作をしない。Cloudflare は無料プランの範囲だけで使う（有料プランへの切り替え、R2 の支払いの登録、Workers Paid が要る機能の有効化をしない）。
- 本番へ出すのは main へのマージで動く Workers Builds だけ。手元から本番へ `cf deploy` しない。検証環境（`party-game-staging`）へ出すのも、人に頼まれたときだけ。
- 同じアカウントにある別のもの、Worker `fit-redesign` と KV の名前空間 `fit-redesign-cache` には触らない（読むだけでも、名前を使い回すのも）。
- Cloudflare の設定はダッシュボードや API で直接変えない。`cloudflare.config.ts` を変えて、デプロイで反映する。機密値を登録したり変えたりするのは、人に頼まれたときだけ。
- Workers KV（`party-game-datasets`）のデータセットを消すのは、人に頼まれたときだけ。空にするとビルドが止まる。

## ゲームとテスト

- ゲームのルール、払い戻しの計算、局面の進み方を変えるのは、要件定義書が変わったときだけ。
- モデルベースのテスト（`test/model/`）とオラクル（`test/oracles/`）の法則は、テストを通すために弱めない。法則とコードが合わなければ、まず要件定義書でどちらが正しいかを確かめる。
- テストを消したり、期待する値をいまの出力に合わせて書き換えたりして通さない。mutator の生き残りを `mutator.accepted.json` に足すのは、どう振る舞うべきかがまだ決まっていないときだけ。理由も書く。
- 保存する形（`src/server/room/usecase/saved.ts`）を変えたら、機械の `version` を上げる。進行中のルームを捨ててよいかは人に確かめる。

## 依存と道具

- 新しい依存は、いまある依存やコードでは足りないことを示してから足す。足す前に人に確かめる。
- pnpm の `minimumReleaseAge`（既定の1日）を緩めない。`pnpm-workspace.yaml` の `minimumReleaseAgeExclude` にも足さない。待ちが明けていない版は使わない。
- `--no-verify` などでフックを飛ばさない。フックが落ちたら直す。
- Cloudflare の操作は cf CLI（`cf`）で行う。Wrangler は使わない。

## 書く前に読むもの

- XState v6（6.0.0-beta.8）、@xstate/test、PixiJS 8、TanStack Start は、古い版の書き方と混ざりやすい。書く前にパッケージに同梱の資料（`node_modules/xstate/docs/` など）を読む。
- 人向けの手順（デプロイ、データセットの上げ方）は `README.md` から辿る。
