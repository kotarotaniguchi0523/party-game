# party-game

懇親会用の水ダウで見られた歌のやつができる

Cloudflare Workers（無料プラン）で動かします。画面とサーバー関数は TanStack Start、ルームは Durable Object（PartyServer）で、1 つの Worker にまとめています。操作は Vite+（`vp`）と Cloudflare CLI（`cf`）で行います。設定の考え方・無料枠の上限・運用手順は [docs/cloudflare.md](docs/cloudflare.md) にまとめています。

## 開発

Node 24（`.node-version`）と pnpm 12.26（`packageManager`）を使います。Git のフックは hk（`hk.pkl`）で流し、hk と jactionlint は mise（`mise.toml`）で入れます。

```sh
mise install                 # hk と jactionlint を入れる
pnpm install                 # 依存を入れ、Git のフックを入れる（hk install。hk がなければ何もしない）
vp dev                       # ローカルで起動（http://localhost:5173、Worker は workerd の中で動く）
vp check                     # 書式・lint・型（先に一度 `vp run types` で Worker の型を作る）
vp run doctor                # React Doctor（React と TanStack Start の書き方。外へは何も送らない）
vp test                      # Node の単体テストと、workerd の中の Worker のテスト
pnpm e2e                     # 本物のブラウザの e2e（Playwright）。グループだけなら pnpm e2e:effects / e2e:flows / e2e:vrt（docs/testing.md）
pnpm vrt                     # 見た目の回帰テスト（= pnpm e2e:vrt。docs/visual-regression.md）
pnpm knip                    # 使っていないファイル・export・依存を探す（設定は knip.jsonc。コミットのフックで流す。CI では流さない）
vp run test:mutation         # main から変えたところだけ壊して、テストが落ちるかを見る（mutator。フックと手元で流し、CI では流さない。docs/testing.md）
hk check --all               # コミットのフックと同じ検査を全部のファイルに（直すなら hk fix --all）
vp run build                 # 画面と Worker のビルド（事前生成を含む。出力は .cloudflare/output）
vp run check-data <JSON>...  # データセットを上げる前の検査
```

### コミットとプッシュのフック

hk（`hk.pkl`）が、コミットのときに stage した中身へ書式・lint（直せるものは直す）、型、knip、React Doctor、ワークフローの jactionlint、変えたところの mutator（45 秒まで）を流し、プッシュのときに `vp test` と送る範囲の mutator（240 秒まで）を流します。止まったら直してからやり直します。飛ばすときは `git commit --no-verify`（1つの段だけなら `HK_SKIP_STEPS=mutator`）。何がどのくらいかかるかは [docs/testing.md](docs/testing.md) の「コミットとプッシュのフック（hk）と CI」にあります。

### 静的検査

CI は `vp check`、React Doctor、jactionlint のどれかが1件でも出したら止まります（React Doctor はプルリクエストのとき）。どれも警告を残さない前提です。knip と mutator は CI では流さず、フックだけで流します。

- `vp check`（設定は `vite.config.ts` の `lint`）: oxlint を型情報つき（`typeAware`、`typeCheck`）で動かす。
  - 種類: correctness、suspicious、perf、pedantic、style、restriction、nursery をすべて error にする。
  - プラグイン: eslint、typescript、unicorn、oxc、react（rules-of-hooks、exhaustive-deps を含む）、react-perf、jsx-a11y、import、promise、node、jsdoc。テスト（`test/**`）には vitest も足す。Vue と Next.js と Jest は使っていない枠組みなので入れない。
  - 数（oxlint 1.96.0）: 規則は全部で 886。使う枠組みに当てはまる 674 のうち 629 が効いていて、外した 45 にはどれも理由を書いている。vitest の 79 のうち外したのは 9（理由つき）。
  - 大きさの上限（`complexity`、`max-statements`、`max-lines-per-function`、`max-depth`、`max-params` など）も効かせる。上限を超えるのは2つの関数だけで、その行に理由を書いて止めている。
  - TanStack Router の ESLint プラグイン（`@tanstack/eslint-plugin-router`）を oxlint の JS プラグインとして動かす（`create-route-property-order`、`route-param-names`）。新しい版は `minimumReleaseAge` の待ちが明けていないので、明けてから上げる。
  - 外した規則、緩めた設定、行ごとに止めたところ（`oxlint-disable`）には、どれもそこに理由を書いている。使わなくなった止め書きは `reportUnusedDisableDirectives` がエラーにする。
- `vp run doctor`（設定は `doctor.config.jsonc`）: React Doctor。既定の規則に加えて、既定で切ってある規則も入れる（TanStack Start 向けを含む。使っていない枠組み向けと、knip と重なる不要コードの検出は除く）。
  - 外へは何も送らない。点数、共有リンク、依存の採点（socket.dev）、利用状況の送信をすべて切っている（ネットワークを切っても動く）。
  - CI では `react-doctor ci install` が書く公式のアクション（`millionco/react-doctor`）で全体を見る。コミットのフックでは stage したファイルだけを見る（`--staged`）。
- jactionlint（jdx の、actionlint を引き継いで手入れしているもの）: `.github/workflows/` と `.github/actions/` を見る。既定の規則に加えて、知らせ（warn、info）でも止める（`--strict-exit`）。外のアクションは commit で、イメージは digest で固定する。

## デプロイ

`main` に入ると Cloudflare の GitHub 連携（Workers Builds）が本番（`party-game`）へデプロイします。手元から出すときは次のとおりです。

```sh
pnpm exec cf deploy --dry-run   # 何が出るかだけ確かめる（Cloudflare へは送らない）
vp run deploy                   # 本番へデプロイ
vp run deploy:staging           # 検証（party-game-staging）へデプロイ
vp run tail                     # 本番のログをリアルタイムで見る
```
