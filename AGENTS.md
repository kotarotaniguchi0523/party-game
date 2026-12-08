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

<!-- BEGIN @tanstack/oracles (template 4) -->

## オラクル（@tanstack/oracles）

`test/oracles/` のオラクルは、設計を法則にして、実装を読み込まない独立したモデルと比べる。オラクルを先に、本番のコードをあとに直す。

- 法則（何を約束するか、その出どころ、限界）は、このリポジトリを保守する人のもの。法則を足したり変えたりするときは、案を出して人に確かめる。決まっている法則を強める（履歴、観察、判定を足す）のは確かめなくてよい。オラクルが持つ本番のコードは、オラクルが通る範囲で、作業が触るところを良くしてよい。
- 案を出す前に、本物を小さなスクリプトで呼んで、出たものを見せる。法則は「どの〜でも」の1文で、出どころ（要件定義書の節、決定した人と日付など）を添える。決まっていないことは限界に書く。
- 欠陥は、まずオラクルに法則と履歴を足して、直す前のコードで落ちることを見せる。それから本番を直して通す。
- オラクルを弱めない。skip、`test.fails`、期待の緩め、判定を止める切り替えを入れない。モデルを本物の出力に合わせて書き換えない。
- モデルは、法則が話すすべての観察を予測できる強さで、利用者が頼る規則を書く（実装の手順を写さない）。法則ごとに較正（判定が断るべき間違った答え）を1つ以上付ける。
- オラクルは抜けの検査（`pnpm gaps`）で流す。各テストファイルの結果を先に出し、抜けを1つずつ出し、最後に `oracle-gaps: done` の1行で終わる。数分かかるので、自分だけのパスのログに書いてバックグラウンドで流し、新しい行を読みながら進める。止めるときは、記録したプロセスの ID で止める（名前で止めない）。`--seed` を付け、この変更の行だけを見るなら `--diff-base main` も付ける。本番のファイルを足したら `gaps` の `--source` にも足す。
- 通っても終わりではない。抜け（どの法則も気づかない本番の書き換え）に「等価」はない。履歴、観察、法則を足して気づかせるか、どの履歴からも見えない死んだコードなら消す（本番の変更なので人に知らせる）。どちらもできない抜けは、キーと証拠を添えて人に知らせる。`mutator.accepted.json`（コミットのフックの mutator）とは別の話で、抜けの検査には受け入れる仕組みがない。
- 見つけた欠陥は、破られた規則と、それを破る生成した入力の割合で知らせる。

使う資料（作業の前に全部読む）:

- 新しい所を探る、オラクルを提案する: `node_modules/@tanstack/oracles/skills/oracles-explore/SKILL.md`
- オラクルを作る、変える、オラクルが持つ本番のコードを変える: `node_modules/@tanstack/oracles/skills/oracles-design/SKILL.md`
- オラクルの変更を見直す: `node_modules/@tanstack/oracles/skills/oracles-review/SKILL.md`。指摘に応えるときは `oracles-evaluate-review/SKILL.md`
- 要件の一覧: `node_modules/@tanstack/oracles/docs/oracle-checklist.md`（ORC-001〜016）

- オラクルのファイル: `test/oracles/*.oracle.test.ts`（モデルと駆動を分けるときは、テストを登録しない `test/oracles/*.ts`）。抜けの検査: `pnpm gaps --seed <n>`（設定は `vitest.oracle.config.ts`）。
- 型と書き方は `vp check` が見る（oxlint と型の検査がオラクルのファイルも読む）。オラクル専用の lint（@tanstack/eslint-plugin-oracles）は、新しい依存になるので入れていない（oxlint の `jsPlugins` で読めるかは確かめていない）。その lint が止めるもの、オラクルのファイルの中の `fc.assert` などの生の検査と、ふつうのテストは書かない。

<!-- END @tanstack/oracles -->
