# テスト

テストの書き方（モックを使わない古典派のテスト、AAA、入力に対する出力だけを見ること）と、テストの強さの測り方（オラクルと抜けの検査）。

## テストの書き方

### 考え方

- 古典派（デトロイト派）のテスト。テストは本物のモジュールを、本番と同じ公開の入口（関数、RoomCore の操作、atoms の書き込み、HTTP と WebSocket）から動かし、本物のデータを流す。モックやスパイで中を差し替えない。
- 確かめるのは、入力に対する出力だけ。返した値、送ったメッセージ、画面が読む値、保存、ログの行、閉じた理由。private のフィールド、中の状態の形、呼ばれた回数や順番、計算のしかたは見ない。中の作りを変えても（リファクタリング）、振る舞いが同じならテストは通り、振る舞いが変われば（リグレッション）落ちる。
- 偽物にしてよいのは、本番がつながる外の境界だけ。時計、ID の出どころ、ログの出口（console）、Workers のバインディング（Rate Limiting）、Durable Object の保存先、演出の描き手（PixiJS の canvas）、端末とルームのあいだの WebSocket。偽物は本番が頼っている型をそのまま満たし、受け取ったものを覚えるか、決めたとおりに答えるだけで、ルールや計算を持たない。
- テストはどれも AAA（Arrange / Act / Assert）で書く（下の「AAA」）。

### 本物のデータ

| もの                                 | どこ                                                   | 使い方                                                                                                                                                                                                                                |
| ------------------------------------ | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 本物のデータセット（`src/data`）     | `test/datasets.ts` の `sampleDatasets()`               | ビルドと同じ読み込み（`scripts/datasets.ts` の `loadDatasets`。ファイル名、形、ID の重複、参照の検査）で読む。src/data は Workers KV の中身で置き換わるので、ID やオッズをテストに書き写さず、データから選ぶ（`sets[0]!.songs` など） |
| テストのデータセット（歌手A、歌手B） | `test/datasets.ts` の `artistA`、`artistB`、`datasets` | 本物のデータにない場合（盤面を `board` で絞る曲、答えのない曲）と、払い戻しの額を決めて確かめるテストのため。どちらもアプリと同じ検査（`checkDataset`）を通したものだけを渡す（通らなければ読み込みで止まる）                         |
| Worker に埋め込んだデータセット      | `virtual:datasets`（`test/worker/`）                   | 本物の Worker に埋め込んだもの。歌手、曲、盤面のワードの ID はそこから選ぶ                                                                                                                                                            |
| ルームの局面                         | 本物の `RoomCore`（`test/fixtures.ts`）                | 局面（`RoomView`）を手で作らない。本物の RoomCore を公開の操作で動かして作り、端末のテストにはその RoomCore が作ったメッセージを流す。サーバーが作れない局面（曲と合わない `played` など）はテストに出てこない                        |
| 画面の撮影（VRT）の局面              | `e2e/fixtures.ts` の `viewOf`                          | 基準の画像を1画素も変えないため、固定のデータセットと決まった局面のまま残す（偽のサーバーが流す）                                                                                                                                     |

### 外の境界の偽物

| 偽物                                            | どこ                          | 代わりにするもの                                                            | 振る舞い                                                                                                                                                                                       |
| ----------------------------------------------- | ----------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FakeClock`                                     | `test/fakes.ts`               | `Date.now`（RoomCore の `now`）                                             | `now` を書き換えて時間を進める。始まりは 1,000,000                                                                                                                                             |
| 連番の ID                                       | `test/fakes.ts`（`roomDeps`） | `crypto.randomUUID`（RoomCore の `newId`）                                  | `id1`、`id2`、… を返す。参加するたびに `memberId` と `token` に続けて2つ使う（最初の参加は `id1` と `id2`）                                                                                    |
| `roomDeps(datasets)`                            | `test/fakes.ts`               | RoomCore の外の境界（`RoomCoreDeps`）                                       | 偽の時計と連番の ID を付けた deps。オラクル（`test/oracles/room-model.ts`）も同じものを使う                                                                                                    |
| `captureConsole(act)`                           | `test/fakes.ts`               | ログの出口（`console` の log、warn、error。Workers Logs が拾うもの）        | `act` のあいだだけ console を差し替え、出した行を `{ level, entry }` の並びで返す。終わったら（投げても）本物に戻す                                                                            |
| `FakeRateLimiter`                               | `test/fakes.ts`               | Workers の Rate Limiting バインディング（`RateLimit`）                      | キーごとに `allowance` 回まで通す。`down` で、バインディングの障害のように投げる                                                                                                               |
| `FakeScene`                                     | `test/fakes.ts`               | 演出の描き手（PixiJS の canvas。`Scene`）                                   | 届いた指示（`play`、`finish`、`destroy`）を `commands` に順に残す。`end()` で描き終わり（context lost）を知らせる。`fails` に挙げた指示で投げる                                                |
| `FakeStorage`、`withLocalStorage(storage, act)` | `test/fakes.ts`               | 端末の保存先（`localStorage`。Node にはない）                               | メモリに置き、置いたものは `items` で見える。`blocked` で、保存を切った端末のように触るたびに SecurityError を投げる。`withLocalStorage` は `act` のあいだだけ置き、終わったら（投げても）戻す |
| `FakeNetwork`、`Terminal`                       | `test/fixtures.ts`            | 端末とルームのあいだの WebSocket（`room.server.ts` と `session.ts` の配線） | 本物の RoomCore と、つないだ端末の本物の store をつなぐ（下の「端末のテスト」）                                                                                                                |
| `meterStorage(code)`                            | `test/worker/party.test.ts`   | Durable Object の保存先（`storage.kv.put`）                                 | 書いた回数（無料枠の1日10万行に数える外への出力）を数える。`fail` で、書けなかったこと（rows written limit）にして投げる                                                                       |
| `openRoom(page, view)`                          | `e2e/fixtures.ts`             | ブラウザから見たルームの WebSocket（`page.routeWebSocket`）                 | データセットと局面を1つ送る。返す `push(view)` で、あとから局面をもう1つ送れる                                                                                                                 |
| `page.route`                                    | e2e の各テスト                | 絵などの取りに行くもの                                                      | 届かないことにする（`route.abort()`）。演出の絵が読めない端末を作る                                                                                                                            |

偽物の型は本番の型（`RateLimit`、`Scene`、`RoomCoreDeps`）から取る。`test/fakes.ts` は本物のコードを型しか読み込まない（オラクルは本物を駆動の中で読み込むため）。

### 組み立て（test/fixtures.ts）

| 関数                                            | 作るもの                                                                                                        |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `createRoom(settings?, datasets?)`              | 部屋番号 1234 の本物の RoomCore と、その deps と偽の時計                                                        |
| `lobbyRoom()`                                   | アリス（t1、司会者）とボブ（t2）が入ったロビー。`go(action)` は司会者の操作                                     |
| `startedRoom(settings?, artistId?, sets?)`      | さらに開始して歌手を選んだ待機                                                                                  |
| `bettingRoom()`                                 | さらに曲A1 の曲名を出して BETスタートした受付中                                                                 |
| `lockedRoom(bets?)`、`revealedRoom(bets?)`      | さらに `bets`（`["alice", "a:1", "a-summer", 100]` のように、だれが置くかを名前で書く）を置いて締めた、開示した |
| `playSong(room, songId, bets?)`                 | 1曲を開示まで進める（待機なら曲名表示、開示のあとなら次の曲から）                                               |
| `lock(room)`                                    | 締切時刻 + 猶予まで時計を進め、アラームで締める                                                                 |
| `stored(core)`、`restoreFrom(room, saved)`      | JSON を通した保存（Durable Object に書くもの）と、そこからの復元                                                |
| `admin`、`hostGo`、`place`、`undoChip`、`types` | 送るメッセージと、返したメッセージの種類                                                                        |
| `asIs`                                          | 何も足さない組み立て（表の行で、そのままの局面を確かめるとき）                                                  |

端末のテスト（`test/atoms.test.ts`）は、本物の RoomCore を `FakeNetwork` でつなぐ。

```ts
// Arrange: 受付中のルームに、アリスの端末をつなぐ（データセットと局面が届く）
const room = bettingRoom();
const network = new FakeNetwork(room);
const alice = network.connect(room.alice);
alice.store.set(atoms.placeBet, "a-summer");

// Act: 送ったメッセージをルームに届け、ルームの返事を端末に届ける
alice.flush();

// Assert: 画面が読む値だけを見る
expect(alice.store.get(atoms.cardStack("a-summer"))).toMatchObject([{ pending: false }]);
```

- `network.connect(memberId)` は端末をつなぐ。同じ参加証で何度でもつなげる（別のタブ）。
- 端末が送ったメッセージは `flush()` までルームに届かない（返事待ちの局面を見るため）。`flush(count)` は先の `count` 個だけを届ける（返事待ちが2枚あるときの確かめ）。`terminal.sent` は WebSocket に載せたメッセージ。
- 本物のルームが作れない知らせが1つだけある。端末は自分の最後の1枚しか外さないので、取り消しへの `notYours` の断りは届かない。そのテストだけは、返事待ちの取り消しへの断りの1通を `terminal.receive` で手で届ける（テストに理由を書いた）。
- `drop({ reached })` は切れたことにする。送ったうち先の `reached` 個だけがルームに届き、返事は届かない。`reconnect()` はつなぎ直し、データセットと局面を受け取る。
- `network.send(memberId, message)`、`network.go(memberId, action)` は、ほかの端末からの操作。`network.alarm()` は締め切りのアラーム。
- 画面が読まない中の atom（返事待ちの一覧、司会者の操作の流れの形、賭けの一覧）は export していない。テストは画面が読む atom（`cardStack`、`spendable`、`confirm`、`adminBusy`、`cardRejection`、`myStake`、`returned` など）で確かめる。

### AAA

- どのテストも `// Arrange`、`// Act`、`// Assert` の印で3つに分ける。準備することがなければ `// Arrange` を書かない。印のあとに短い説明を足してよい（`// Act: 4桁を打ち…`）。
- Act は1つ。操作を2回以上して確かめたいときは、テストを分けるか、表のテスト（`it.for`）にする。前の操作は次のテストの Arrange に置く（組み立ての関数にまとめる）。
- ふつうの `for` の中で確かめない。入力を並べるなら `it.for` の表にし、1行が1つのテストになるようにする。
- Act に入れてよいのは、1つの振る舞いに要る待ちだけ（返事を届ける `flush()`、画面が描き終わるのを待つ `toBeVisible()`）。
- 性質のテスト（fast-check）は、性質の関数の中で AAA にする（Arrange は fast-check が作る入力）。
- モデルのテスト（`test/model/`）とオラクル（`test/oracles/`）は、枠組みのほうが AAA になっている。モデルのテストは、モデルと SUT の用意が Arrange、`testPaths` と `propertyTest` が Act、網羅の確かめが Assert（`it` の中に印を書いた）。オラクルは、履歴が Arrange、駆動が Act、判定が Assert（ファイルの節の見出し。下の「オラクルとは」）。

### モックを使わない（lint）

`vite.config.ts` の lint が、次を見つけたら誤りにする（`vp check` と CI で止まる）。

| ファイル  | 規則                                                              | 禁じるもの                                                                                                                                                                                     |
| --------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/**` | `vitest/no-restricted-vi-methods`                                 | `vi.mock`、`vi.doMock`、`vi.unmock`、`vi.importMock`、`vi.importActual`、`vi.hoisted`、`vi.mocked`、`vi.fn`、`vi.spyOn`、`vi.stubGlobal`、`vi.stubEnv`、`vi.useFakeTimers`、`vi.setSystemTime` |
| `test/**` | `vitest/no-restricted-matchers`                                   | 呼ばれた回数や引数を見る確かめ（`toHaveBeenCalled*`、`toHaveReturned*`、`toHaveResolved*`）                                                                                                    |
| `e2e/**`  | `eslint/no-restricted-imports`、`eslint/no-restricted-properties` | `vitest`、`vite-plus/test` の読み込みと、`vi.mock`、`vi.fn`、`vi.spyOn` など                                                                                                                   |

外の境界の偽物が要るときは、`test/fakes.ts` に本番の型を満たすクラスか関数として足す（`vi.fn` で作らない）。

ほかに Vitest の規則で、書き方を揃える。テストはどれも最上位の `describe` の中に置く（`require-top-level-describe`）。`beforeEach` などの前後の処理は使わず、組み立ての関数を Arrange で呼ぶ（`no-hooks`）。1つのテストの `expect` は 7 まで（`max-expects`）。`it` と `expect` のまとまりの前後に空行を置く（`padding-around-*`）。外した Vitest の規則は `vite.config.ts` に理由を書いた。

### e2e

- `e2e/routing.spec.ts`: 経路（部屋番号の確かめ、`?perf=1`、トップからの参加）。参加の流れは開発サーバーの本物のルームを使う。
- `e2e/effects.spec.ts`: 結果発表の当たりの演出を、本物のブラウザと本物の PixiJS で流す（`reducedMotion: "no-preference"`）。絵を読み込めたときだけ canvas を作り、読み込めない（`page.route` で斜めの金貨の絵を落とす）ときは canvas を作らずに、どちらも残高が増えたあとの額で終わることを確かめる。
- `e2e/vrt.spec.ts`: 見た目の回帰テスト（`docs/visual-regression.md`）。

## テストの強さの測り方（オラクルと抜けの検査）

道具は2つある。オラクルだけで判定する `oracle-gaps`（このページの前半）と、Node で流すテストの全部で判定する mutator（後半の「mutator（Node のテストの全部で測る）」）。

ルームのルール（賭け、取り消し、締め切り、払い戻し、デモ、保存と復元）と、チップと金貨の山の置き方を、どこまでテストが確かめているかを測る手順。道具は TanStack Oracles（`@tanstack/oracles` 0.0.1。アルファ版）。コードをわざと少しずつ壊し（ミューテーション）、壊したコードをオラクルが断るかを1つずつ確かめる。断らなかった壊し方（生き残り）は、テストの抜けか、要らないコードか、決まっていない約束を指す。

### オラクルとは

オラクルは、1つの約束（法則）を、法則の文、モデル、履歴、駆動、判定の5つに分けて書いた性質のテスト（`oracleProperty`）。`test/oracles/` にあり、`vp test` で毎回流れる。

| 部分                  | すること                                                                                                                  | テストの形 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------- |
| 法則（law）           | 約束の文、出どころ（要件定義書、デザインドック、コードの冒頭の説明）、判定しないこと                                      | -          |
| 履歴（histories）     | fast-check で作る操作の並びと、局面に必ず届く作った履歴（constructed）                                                    | Arrange    |
| 駆動（driver）        | 本物のコード（RoomCore、layoutPile、layoutHoard）に履歴を流し、公開の出力（送るメッセージ、view、保存、置き方）を記録する | Act        |
| モデルと判定（check） | 要件から書いたモデルの答えか、不変条件と比べ、違えば法則の名前で断る                                                      | Assert     |

決まりごと:

- 偽物は外の境界（時計、ID、保存先）だけ。時計は偽の時計、ID は連番、保存は JSON の文字列。機械、台帳、データセットは本物を使い、モックやスパイは使わない。
- 判定は公開の出力だけを見る。private のフィールドや、呼ばれた順番は見ない。
- 本物のコードは駆動の中で `import()` する。読み込みで投げた例外も「本物は落ちない」で断るため（`test/oracles/crash.ts` の `guarded`）。型だけは上で import してよい。
- 持ち主（`owns`）はファイル名の文字列をそのまま書く（`oracle-gaps` がソースを読んで集めるので、変数や関数にしない）。
- 計算の量の法則（`work: { ratio: 1 }`）を全部に付けた。同じ履歴で本物より多く計算する壊し方（作り置きを消す、繰り返しを増やす）を断る。

### オラクルの一覧

| ファイル                                          | 持ち主                                                                 | 法則                                                                                                                                                                                                                                                       |
| ------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `room.oracle.test.ts`（モデルは `room-model.ts`） | `room-ledger.ts`、`room-machine.ts`、`demo-machine.ts`、`room-core.ts` | 賭けの返事（宛先と理由）、残高と賭け（置く、外す、開示、中断、取り消し、救済、開始、デモ）、残高は負にならない、進行（局面、版番号、設定、チーム、名前、歌手、曲、締切、アラーム、答え、デモ、peek、知らない ID からの操作）、最終結果（同じ値なら先の曲） |
| `room-core.oracle.test.ts`                        | `room-core.ts`                                                         | 戻しても同じ（どこで保存から戻しても、そのあとの返事、view、保存が同じ）、変わったときだけ書く（dirty でないときの保存は置いてある保存と同じ）、断りと入口（refuse、合言葉、部屋番号の使用中、満員、始まってからの参加、戻せない保存、データセット）       |
| `chip-layout.oracle.test.ts`                      | `chip-layout.ts`                                                       | 帯に収まる、見せる額と返事待ち、両替は持ち分を超えたときだけ、小さな揺らぎ、置き足しても前の絵は動かない、大きい額ほど見た目の量が多い、同じ入力と行き先、先頭のチームと散らすものと名前と描く順                                                           |
| `coin-layout.oracle.test.ts`                      | `coin-layout.ts`                                                       | 空と収まる、大きいほど高く多い（散らばりも広がる）、描く順とチップの形、柱と散らばりとチップ（物の形、端の柱2〜3本、内側の傾いた低い山、寝た金貨と立てかけた金貨、手前のチップの山の数）                                                                   |

ルームのモデルは要件定義書とデザインドックから書いた純粋なステップ関数で、実装を読み込まない。テストのデータセット（`test/datasets.ts`）に、オラクルだけで歌手C（2曲の答えのワードが同じオッズ）を足している。最終結果の「同じ値なら先の曲」を通すため。

`test/model/` の @xstate/test のモデルのテストはそのまま残した。`oracle-gaps` はふつうのテストを情報として流すだけで、壊し方の判定には使わない。

### 流し方

| コマンド                                                                              | すること                                                                                                                                                                                      | 時間（4コア） |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `vp test`                                                                             | オラクルを含む全部のテスト。オラクルは決まった seed 20261206 と、毎回変わる seed の2本ずつ流れる                                                                                              | 約 13 秒      |
| `ORACLE_RUNS_MULTIPLIER=10 vp test run --config vitest.oracle.config.ts test/oracles` | 生成する履歴を10倍にした重い試し（手元で、法則やモデルを変えたとき）                                                                                                                          | 約 48 秒      |
| `vp run gaps`（`pnpm gaps`）                                                          | 6つのファイルを壊して、オラクルが断るかを全部確かめる。`--seed 1` でオラクルの「毎回変わる seed」を固定（`ORACLE_SEED`）、`--out <dir>` で結果の置き場所、`--only <id,id>` で選んだ壊し方だけ | 約 65 分      |

- `vp run gaps` は `vitest.oracle.config.ts`（projects のない、Node だけの設定）を使う。`oracle-gaps` が Vitest の projects を断るため。オラクルの法則は `test/oracles/` だけで、ほかのテストは情報として流れる。
- 流しているあいだ、リポジトリの直下に `.oracle-gaps-<番号>/` と、オラクルの写し（`.oracle-gaps-<番号>-*.test.ts`）ができ、終わると消える。流しているあいだにオラクルやソースを書き換えない。`vp check` はこの写しの型の誤りも拾う。
- CI には入れない（数十分かかる）。オラクルは `vp test` の中で毎回流れる。
- 落ちたオラクルは、出力の `Replay:` の行（`ORACLE_SEED`、`ORACLE_PATH`、`ORACLE_PROPERTY`、`ORACLE_UNIT`）をそのまま付けて流すと、同じ履歴を流し直せる。

### 生き残りの読み方

結果は `--out` の場所の `summary.md`（表）、`results.jsonl`（1行に1つの壊し方）に出る。生き残りには種類が付く。種類ごとにすることが決まっている。

| 種類                 | 意味                                                               | すること                                                                                           |
| -------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `not-judged`         | 出力は変わったが、どの法則も断らなかった                           | 法則が足りない。約束として決まっていれば法則を足す。決まっていなければ「決めていない数」として残す |
| `not-observed`       | 中の値は変わったが、記録した出力が変わらなかった                   | 観察が足りない。公開の出力で見えるものを記録する                                                   |
| `not-distinguished`  | どの履歴でも出力が変わらなかった                                   | 違いが出る履歴を足す。どんな入力でも違いが出なければ要らないコード                                 |
| `branch-never-taken` | `if` の片方に一度も入らなかった                                    | その枝に入る履歴を作った履歴に足す。本番で入れない枝なら要らないコード                             |
| `not-infected`       | 比べる値が、どの履歴でも境目に来なかった（`<` と `<=` が同じ答え） | 境目ちょうどの履歴を足す                                                                           |
| `unreached`          | その行を通る履歴がなかった                                         | 通る履歴を足す                                                                                     |
| `extra-work`         | 出力は同じで、計算が増えた                                         | `work` の上限を付ける                                                                              |
| `crashed`            | 本物か判定が例外を投げ、どの法則も断らなかった                     | 例外を観察にして断る（`guarded`）                                                                  |
| `setup-error`        | 読み込みで落ちた                                                   | 本物を駆動の中で読み込む                                                                           |
| `indeterminate`      | 終わらなかった（止まらない繰り返し）                               | 法則では断れない。止まらないことを残す                                                             |

「同じ動きの壊し方（equivalent mutant）」という逃げ道はない。生き残りは、履歴、観察、法則のどれかが足りないか、要らないコードか、決めていない約束か、のどれか。

### 結果（2026-12-06、`--seed 1`、4コア）

前は、既存のテスト（`test/` と `test/model/` の、6つのファイルにかかわるもの）を1つのオラクルに包んで「既存のテストが通る」だけを法則にして測った（ふつうのテストのままでは `oracle-gaps` が壊し方を判定しないため。測ったあと消した）。後は、このオラクルで測った値。点は「断った数 ÷ 作った壊し方の全部」。

| ファイル          | 前: 断った / 全部 | 前の点 | 後: 断った / 全部 | 後の点 | 後の生き残り                        |
| ----------------- | ----------------- | ------ | ----------------- | ------ | ----------------------------------- |
| `room-ledger.ts`  | 54 / 54           | 100.0% | 54 / 54           | 100.0% | なし                                |
| `room-machine.ts` | 276 / 363         | 76.0%  | 357 / 359         | 99.4%  | not-distinguished 1、not-infected 1 |
| `demo-machine.ts` | 32 / 53           | 60.4%  | 53 / 53           | 100.0% | なし                                |
| `room-core.ts`    | 365 / 387         | 94.3%  | 385 / 385         | 100.0% | なし                                |
| `chip-layout.ts`  | 200 / 250         | 80.0%  | 248 / 250         | 99.2%  | indeterminate 2                     |
| `coin-layout.ts`  | 67 / 115          | 58.3%  | 95 / 115          | 82.6%  | not-judged 20                       |
| 合計              | 994 / 1222        | 81.3%  | 1192 / 1216       | 98.0%  | 24                                  |

- 前の生き残り 228 の内訳: not-distinguished 99、not-judged 95、extra-work 14、setup-error 10、branch-never-taken 3、not-infected 3、not-observed 2、unreached 2。
- 後の全部が 6 減ったのは、生き残りが本番で通らないことを示したコードを消したから（下の「消したコード」）。
- 後の値は、全部を流した1回（1216、断った 1189）のあと、生き残った 27 をオラクルを直して `--only` で流し直した結果（3つを断った）を合わせたもの。
- `vp test` の時間（4コア、2回目から）: オラクルなし 7.1〜7.2 秒、オラクルあり 12.6〜13.3 秒（テスト 133 → 1071）。

#### テストをモックなしに書き直したあと（2026-12-06、`--seed 1`）

断った数 1196 / 全部 1221（97.9%）、生き残り 25（結果は作業用の置き場の `oracles-after-rewrite/`）。

| ファイル          | 断った / 全部 | 点     | 生き残り             |
| ----------------- | ------------- | ------ | -------------------- |
| `room-ledger.ts`  | 54 / 54       | 100.0% | なし                 |
| `room-machine.ts` | 358 / 359     | 99.7%  | not-infected 1       |
| `demo-machine.ts` | 53 / 53       | 100.0% | なし                 |
| `room-core.ts`    | 388 / 390     | 99.5%  | branch-never-taken 2 |
| `chip-layout.ts`  | 248 / 250     | 99.2%  | indeterminate 2      |
| `coin-layout.ts`  | 95 / 115      | 82.6%  | not-judged 20        |

- 前の回と同じ壊し方 1177 は、断ったかどうかが1つも変わらなかった（どちらも 1154 を断った）。
- 全部の数が変わったのは、lint に合わせてソースを書き換えたから（`!` を、ないときに投げる形にした、`sort` を `toSorted` にした、など）。消えた壊し方 39 のうち生き残りは `room-machine.ts:77` の `?.` の1つ（その行がなくなった）。増えた 44 のうち生き残りは、`room-core.ts` の `bet()` の「受け付けた賭けが見つからない」「取り消した賭けが見つからない」で投げる2つの枝（branch-never-taken）。受け付けたなら必ずあるので本番では入らない、型のための守り。
- 下の表の行の番号は前の回のもの。`room-machine.ts:84` はいま 88 行目、`chip-layout.ts:192` はいま 194 行目。

#### 残っている生き残り

| 場所                                           | 壊し方                                                                    | 種類              | 残す理由                                                                                                                                                                                                   |
| ---------------------------------------------- | ------------------------------------------------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `room-machine.ts:77`                           | `find(...)?.odds` → `find(...).odds`                                      | not-distinguished | 賭けたワードがデータセットにないときだけ違う。賭けは盤面のワードにしか置けないので、保存したルームを戻すあいだにデータセットが入れ替わったときだけ起きる。そのときどうするかは決まっていない（約束の問い） |
| `room-machine.ts:84`                           | 1曲の増減の `>` → `>=`                                                    | not-infected      | 同じ曲の中で同じ増減のチームが並んだときの選び方は決まっていない（法則で許している）。増減 0 は最終結果に出ない                                                                                            |
| `chip-layout.ts:152`                           | 両替の最後の `return false` → `true`                                      | indeterminate     | 両替の繰り返しが止まらない。止まらない壊し方は法則では断れない（道具の決まり）                                                                                                                             |
| `chip-layout.ts:192`                           | `shownCount(...) > ... && colourUp(...)` の `&&` → `\|\|`                 | indeterminate     | 同じ                                                                                                                                                                                                       |
| `coin-layout.ts:50`、`51`                      | 柱の高さの揺らぎ `0.85 + 0.3a` の符号、柱の x の揺らぎ `(b - 0.5)` の符号 | not-judged        | 揺らぎの幅と向きは決めていない数                                                                                                                                                                           |
| `coin-layout.ts:67`、`68`、`69`                | 傾いた山の y、z、傾きの式の符号                                           | not-judged        | 傾いた山の奥行きと傾きの向きは決めていない数                                                                                                                                                               |
| `coin-layout.ts:72`、`81`                      | 散らばりの幅 `spread` の式                                                | not-judged        | 散らばりの幅は決めていない数（「大きいほど広い」は傾いた山で確かめている）                                                                                                                                 |
| `coin-layout.ts:75`                            | 立てかけた金貨の割合 `i % 4 === 3` → `!==`                                | not-judged        | 寝た金貨と立てかけた金貨の割合は決めていない（両方あることは確かめている）                                                                                                                                 |
| `coin-layout.ts:83`、`84`（3つ）               | 金貨の z の `- 0.01`、傾きの `(b - 0.5)` の符号                           | not-judged        | 同じ奥行きの中の描く順と、傾きの向きは決めていない数                                                                                                                                                       |
| `coin-layout.ts:89`、`92`（3つ）               | チップの額面と山の数の境目 `>=` → `>`                                     | not-judged        | 何段目から 500 のチップにし、何段目から山を増やすかは決めていない（level 1 で 0、HOARD_MAX で 2、減らないことは確かめている）                                                                              |
| `coin-layout.ts:95`（3つ）、`96`、`104`、`107` | チップの山の x、2つの山の入れ替え、1つの山の枚数、チップの揺らぎの符号    | not-judged        | チップの山の位置と枚数と揺らぎは決めていない数                                                                                                                                                             |

金貨の山（`coin-layout.ts`）の 20 は、どれも冒頭の説明 1〜4 が決めていない数（揺らぎの幅と向き、割合、境目、位置）。決めるなら、説明に書いてから法則にする。説明 1 の「奥の柱ほど高い」は、揺らぎのせいで約 0.12% の入力で成り立たないので法則にしていない。

#### 消したコード

本番で通らないことを生き残りが示したので消した（ルールは変えていない）。

- `room-machine.ts` の締め切りのイベントの中の `if (event.now < context.deadline + GRACE_MS) return undefined`。締め切りのイベントを送るのは `RoomCore.deadline()` だけで、送る前に同じ比べ方（`now < at`）をしているので、この枝には入らない。イベントから `now` を外し、時計を読んで決めるのは RoomCore だけにした。
- `room-core.ts` の `result[0]?.to` の `?.`。`admin()` はいつも1つ以上の知らせを返す。

#### 見つけた約束の問い

- 休止から戻した直後の局面の知らせ（締め切った分）の `serverNow` は、戻したときの時刻になる。
- 戻した直後から次の操作かアラームまでのあいだ、締切を過ぎていれば、戻したほうの view、peek、alarmAt はもう受付終了に見える（締めた分の知らせは次の操作で送る）。
- 取り消し（`bet.undo`）の同じ操作番号の送り直しは、置く（`bet.place`）と違って重ねて受け付けない仕組みがない。
- 計算の量の法則（`work: { ratio: 1 }`）は、最終結果の同じ値の選び方（`>` と `>=`）のように、法則では許している違いでも、計算が増える壊し方を断ることがある。

## mutator（Node のテストの全部で測る）

`@mizchi/mutator` 0.5.7（2026-12-04 公開の最新版。pnpm の公開からの日数の決まり `minimumReleaseAge` を緩めずに入る）。`src` のコードを少しずつ壊し、壊したまま Node で流すテストの全部（`test/*.test.ts`、`test/model/`、`test/oracles/`）を流して、どれかが落ちるかを見る。`oracle-gaps` との違いは次のとおり。

|                  | `oracle-gaps`（`vp run gaps`）                 | mutator（`vp run test:mutation`）                                                                 |
| ---------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| 判定に使うテスト | オラクルだけ（ふつうのテストは情報として流す） | Node で流すテストの全部（オラクルも、ふつうのテストも、モデルのテストも）                         |
| 壊すファイル     | オラクルの持ち主の6つ                          | `src/**/*.ts` の全部（`mutator.config.json`）                                                     |
| 計算の量         | `work` の法則で、計算が増える壊し方も断る      | 見ない。出力が同じなら生き残る                                                                    |
| 壊し方           | 道具の壊し方。型の合わないものも流す           | Stryker と同じ種類。型の合わない壊し方は TypeScript で先に外す（`CompileError`。流さない）        |
| 生き残りの分け方 | 種類（not-judged、not-observed など）で出す    | Survived（通るテストがあるのに落ちない）と NoCoverage（どのテストも通らない）だけ                 |
| 同じ動きの壊し方 | 逃げ道はない                                   | `mutator accept <key> --reason` で理由を付けて `mutator.accepted.json` に残す（Ignored になる）   |
| 時間（4コア）    | 6つのファイルで約 65 分                        | 全部で約 35 分（作り置きなし）。2回目からは、変わったコードと、変わったテストが通るところだけ流す |

### 流し方

| コマンド                                         | すること                                                                                                    | 時間（4コア）                                                             |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `vp run test:mutation`（`mutator --since main`） | main からの差分にある壊し方だけ                                                                             | 作り置きなしで、2ファイルの小さな差分 57 秒、30 ファイルの差分 4 分 26 秒 |
| `vp run test:mutation:all`（`mutator`）          | `src` の全部                                                                                                | 作り置きなしで 35 分（`-j 3`）。テストを足したあとの2回目からは 6〜17 分  |
| `npx mutator --only <key> --only <key>`          | 選んだ壊し方だけ（テストを足したあとの確かめ）。key は `--reporter agent` か `--reporter json` の出力にある | 20〜30 秒                                                                 |
| `npx mutator accept <key> --reason "..."`        | 同じ動きの壊し方を `mutator.accepted.json` に残す（コミットする）                                           | -                                                                         |

- 設定は `mutator.config.json`。`vitestConfig` に `vitest.oracle.config.ts`（projects のない、Node だけの設定。`oracle-gaps` と同じ）を渡す。knip には、この設定を入口として足した（`knip.jsonc`）。
- **workerd の中のテスト（`test/worker/`）は流せない。** Worker の層を含む `vitest.config.ts` でも最初の流し（dry run）は通るが、時間切れの壊し方を流し直すときに mutator がテストの流し手を作り直すと、`@cloudflare/vitest-plugin` が `AssertionError: Message received from Worker before initialisation` で落ちる（mutator は終了コード 7）。そのため、Worker の入口（`room.server.ts`、`party.server.ts`、`rooms.functions.ts`、`server.ts`、`start.ts`）は、どのテストも通らない（NoCoverage）。
- 作り置き（`.mutator/snapshot.json`）と報告（`.mutator/report/`）は `.gitignore` に入れた。作り置きは include と exclude の組ごとに分かれる。
- CI では、プルリクエストのときだけ、別の job（`mutation`）で `mutator --since origin/<base> --time-budget 480` を流す。作り置きはブランチごとに `actions/cache` で残す。落ちなかった壊し方は差分の注釈（警告）に出すだけで、止めない（`--fail-on-survived` も `thresholds.break` も付けていない）。main への push では流さない。

### 結果（2026-12-06、4コア、`-j 3`）

前は、mutator を入れた時点のテストで、全部を流した1回目。後は、テストを足して、同じ動きの壊し方を受け入れたあと。点は「落ちた（Killed と Timeout）÷（落ちた + Survived + NoCoverage）」で、`CompileError`（型の合わない壊し方）と `Ignored`（ログだけの行と、受け入れた壊し方）は数えない。

| ファイル                  | 壊し方 | 前の点 | 前の Survived / NoCoverage | 後の点 | 後の Survived / NoCoverage | 受け入れた |
| ------------------------- | ------ | ------ | -------------------------- | ------ | -------------------------- | ---------- |
| `server/room-ledger.ts`   | 63     | 100.0% | 0 / 0                      | 100.0% | 0 / 0                      | 0          |
| `server/room-machine.ts`  | 292    | 96.8%  | 6 / 0                      | 99.5%  | 1 / 0                      | 3          |
| `server/demo-machine.ts`  | 29     | 100.0% | 0 / 0                      | 100.0% | 0 / 0                      | 0          |
| `server/room-core.ts`     | 422    | 94.4%  | 9 / 2                      | 98.4%  | 1 / 2                      | 6          |
| `server/common.server.ts` | 63     | 91.7%  | 3 / 0                      | 100.0% | 0 / 0                      | 1          |
| `server/log.server.ts`    | 70     | 55.0%  | 11 / 7                     | 90.0%  | 0 / 4                      | 0          |
| `client/atoms.ts`         | 679    | 75.2%  | 72 / 14                    | 100.0% | 0 / 0                      | 12         |
| `client/chip-layout.ts`   | 293    | 78.4%  | 48 / 0                     | 88.5%  | 25 / 0                     | 4          |
| `client/coin-layout.ts`   | 158    | 53.7%  | 63 / 0                     | 53.7%  | 63 / 0                     | 0          |
| `client/pass.ts`          | 25     | 0.0%   | 0 / 13                     | 100.0% | 0 / 0                      | 0          |
| `client/room-url.ts`      | 7      | 50.0%  | 1 / 0                      | 100.0% | 0 / 0                      | 1          |
| `client/transition.ts`    | 65     | 67.9%  | 2 / 7                      | 74.1%  | 0 / 7                      | 1          |
| `components/team.ts`      | 10     | 0.0%   | 1 / 8                      | 100.0% | 0 / 0                      | 0          |
| `shared/dataset.ts`       | 101    | 94.0%  | 4 / 0                      | 100.0% | 0 / 0                      | 0          |
| `shared/demo.ts`          | 37     | 30.8%  | 18 / 0                     | 100.0% | 0 / 0                      | 0          |
| `shared/payout.ts`        | 34     | 100.0% | 0 / 0                      | 100.0% | 0 / 0                      | 0          |
| `shared/protocol.ts`      | 48     | 22.9%  | 27 / 0                     | 100.0% | 0 / 0                      | 0          |
| `shared/rules.ts`         | 16     | 100.0% | 0 / 0                      | 100.0% | 0 / 0                      | 0          |
| 合計（`src` の 34）       | 3882   | 43.9%  | 265 / 1182                 | 51.6%  | 90 / 1144                  | 28         |

- 合計の点が低いのは、Node のテストが通らないファイル（NoCoverage）を含むから。画面の演出（`effects/` の hit、flight、sound、winner、stage と、runner の DOM の部分）、つなぎ方（`session.ts`。WebSocket と document）、計測（`perf.ts`）、`dom.ts`、`tokens.ts`、`components/clock.ts`、Worker の入口（上）。どれも画面のテスト（Playwright）か workerd の中のテストでだけ通る。
- 上の表のファイルに残る NoCoverage: `log.server.ts` の `requestIdOf` とリクエストごとのロガー（Worker の入口からだけ呼ぶ）、`room-core.ts` の「受け付けた賭けが台帳にない」の例外の文（本番で通らない守り）、`transition.ts` の `showChange`（document と React の Transition）。
- 時間: 1回目の全部の流しは 2114 秒（型で外した残りの 1200 ほどを流した）。テストを足したあとの2回目は 1040 秒（`oracle-gaps` を同時に流していた）、受け入れたあとの3回目は 369 秒。最初の流し（dry run、37 のテストファイル）は約 33 秒。
- `vp test` は 18 → 39 のファイル、1098 → 1189 のテスト（約 29 秒）。

### 足したテスト

mutator の時期に、まず 21 の新しいファイル（ルームの画面の局面を手で作る `test/room-store.ts` を含む）として足し、あとで本物の `RoomCore` と `FakeNetwork` で書き直して、前からあるファイルへ寄せた。`test/room-store.ts` は消した。前からあるテストと同じことを確かめていたものは寄せずに消した。

| 足したときのファイル            | 確かめること                                                                                                                       | 寄せた先                                        |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `client-message-schema.test.ts` | 端末から届くメッセージの形（司会者の操作の全部、要る項目、断る値）。`safeParse` は断っても `output` を入れるので、`success` も見る | `shared.test.ts`                                |
| `dataset-format.test.ts`        | データセットの ID の文字と長さ、オブジェクトでないもの、デモのデータセット                                                         | `shared.test.ts`                                |
| `team-format.test.ts`           | チームの残高の書き方と色                                                                                                           | そのまま（表のテストにした）                    |
| `room-best-hit.test.ts`         | 最終結果の最高配当ワード（高いオッズを先に当てたら、あとの低いオッズで置き換えない）                                               | `room-core.test.ts`                             |
| `room-song-choice.test.ts`      | 開示まで済んだ曲は次の曲に選べない                                                                                                 | 消した（`room-core.test.ts` にある）            |
| `song-id-per-artist.test.ts`    | 流した曲は歌手ごとに覚える（`src/data` の2つは、どちらも `s001` から始まる）                                                       | `room-core.test.ts`（本物のデータセット）       |
| `room-undo-reply.test.ts`       | 取り消しの返事は、外したチップのチームの残高を載せる                                                                               | `room-core.test.ts`                             |
| `room-demo-undo.test.ts`        | デモの中で開示を取り消しても、デモの台帳はそのまま                                                                                 | `room-core.test.ts`                             |
| `room-restore-version.test.ts`  | 機械の版が違う保存（ルームとデモ）は戻さない                                                                                       | 消した（`room-core.test.ts` にある）            |
| `server-fn-guard.test.ts`       | content-length のない GET を通す、HSTS の値                                                                                        | `common.test.ts`                                |
| `log-format.test.ts`            | ログの重さ、cause のたどり方、Error でないもの                                                                                     | `log.test.ts`（console は `captureConsole`）    |
| `stage-change-abort.test.ts`    | 受付中と受付終了から曲名表示へは「戻る」                                                                                           | `effects.test.ts`                               |
| `pass-storage.test.ts`          | 参加証を端末に置いて読む、保存を切った端末                                                                                         | そのまま（`FakeStorage` と `withLocalStorage`） |
| `chip-pile-geometry.test.ts`    | 列を左右同じに散らす、小さくしても縦横の比と縁の厚みの比は同じ、2000 で寝かせたチップと金貨を同じ数、散らすものは自分の列の近く    | `chip-layout.test.ts`                           |
| `win-tier.test.ts`              | 開示の演出の段階（300 で medium、1000 で large、いちばん高いオッズを当てたら jackpot）                                             | `atoms.test.ts`                                 |
| `bet-deadline-clock.test.ts`    | 締切の直前は置け、ちょうどからは置けない。サーバーの時計とのずれ（`vi.useFakeTimers` をやめ、ルームの偽の時計とのずれで作る）      | `atoms.test.ts`                                 |
| `bet-replies.test.ts`           | 置いた、外したの知らせ、返事待ち、却下の印と知らせ                                                                                 | `atoms.test.ts`                                 |
| `admin-request-flow.test.ts`    | 確認ダイアログを開く操作、取り消せない操作、返事を待つあいだ                                                                       | `atoms.test.ts`                                 |
| `reconnect-chips.test.ts`       | つなぎ直したときに手元へ戻すチップ（練習の最中のまま、同じ曲の受付中か受付終了のときだけ。ほかの歌手の同じ ID の曲では戻さない）   | `atoms.test.ts`                                 |
| `result-celebrations.test.ts`   | 開示の演出と最終結果の演出を1回だけ出す（デモから戻っても繰り返さない、は前からあるので消した）                                    | `atoms.test.ts`                                 |
| `room-screen-state.test.ts`     | 自分と自チーム、置けない局面、ラウンドの番号、デモの印、盤面とカードの山の作り直し（受付終了では置けない、は前からあるので消した） | `atoms.test.ts`                                 |

- `vp test` は、寄せる前が 39 のファイル、1553 のテスト。寄せたあとは 20 のファイル、1591 のテスト（表のテストの行が増えた）。
- 寄せたあと、`atoms.ts` に 7 の生き残りが出た（手で作った局面では通っていた、作り直した値の同じさの比べ）。どれも、先に atom を読んでから局面を変えて確かめるテストを `atoms.test.ts` に足して倒した（1594 のテスト）。`selectAtom` の同じさの比べは、前の値を読んだことがあるときにだけ効く。

### 受け入れた壊し方（`mutator.accepted.json`、28）

どんな入力でも見える違いが出ないもの（同じ動き）か、道具が見誤るもの。1つずつの理由はファイルに書いた。

- 同じ動き（26）: `room-core.ts` の機械の版の確かめ（4。`xstate/persist` の `restoreActor` も版の違う保存を error の局面にし、次の行で null になる）、`dirty` の合言葉と版番号の比べ（2。どちらも room と一緒に変わる）、`room-machine.ts` の盤面の作り置き（1。計算だけ増える。`oracle-gaps` は計算の量の法則で断る）、`atoms.ts` の 12（作り直した配列の中身が同じ、届かない枝、サーバーが守る決まりで出ない組み合わせ）、`chip-layout.ts` の 4（最初の絵で割る数が 0、行き先を出すための試しのチップ）、`common.server.ts`、`room-url.ts`、`transition.ts` の 1 ずつ。
- 道具の限界（2）: `room-machine.ts` の機械の版の文字（`version: "1"`）と、締め切りの `context: { deadline: null }`。ルームの機械はデータセットの組ごとに1回だけ作るので（`room-core.ts` の `machines`）、mutator は最初に機械を作ったテストしか通らないと見て、そのテストだけを流す。手で壊すと、前者は `room-core.test.ts` の1つ、後者は 51 のテストが落ちる。

### 残っている生き残り（Survived 90）

| 場所                                           | 壊し方                                                                                                   | 残す理由                                                                                                                                                                                  |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `room-machine.ts:82`                           | 最高配当の `odds >` → `>=`                                                                               | 同じ曲の中で、いちばん高いオッズの当たりに2チーム以上が賭けたとき、最高配当にどのチームを出すかは決まっていない（上の `room-machine.ts:84` の、同じ増減のチームの選び方と同じ種類の問い） |
| `room-core.ts:313`                             | `message.type === "bet.place" &&` → `true &&`                                                            | 取り消し（`bet.undo`）の操作番号が、置いたチップの操作番号と同じだったときにどうするかは決まっていない（上の「見つけた約束の問い」の取り消しの送り直しと同じ）                            |
| `chip-layout.ts:249`、`253`、`289`（6）        | 列の揺らぎの x と傾き、散らすものの傾きの式（`*` → `/`、符号）                                           | 揺らぎの幅と向きは決めていない数（「小さな揺らぎ」の上限の中に収まる）                                                                                                                    |
| `chip-layout.ts:160`、`279`（2）               | 揺らぎの種（ハッシュの繰り返しを1回増やす、散らすものの種の文字を空に）                                  | 揺らぎの値そのものは決めていない                                                                                                                                                          |
| `chip-layout.ts:280`、`281`（4）               | 散らすもののチップと金貨の順（`i % 2 === 0` → `!==`）と大きさ                                            | どちらを先に置くか、寝かせたものの大きさは決めていない（同じ数ずつ置くことは確かめている）                                                                                                |
| `chip-layout.ts:282`、`286`（9）               | 散らすものの x（端の余白、左右に振る順、振る幅）                                                         | 散らす位置は決めていない（自分の最初の列の近くに置くことは確かめている）                                                                                                                  |
| `chip-layout.ts:210`、`213`、`220`、`258`（4） | 列の端の余白 `- 0.002`、3列までの描く順、奥の列の高さ `DEPTH * scale`、列の上の位置の `edge * squeeze`   | 丸めの余白、重ならない列の描く順、奥の列の下げ幅、詰めたときの列の上の位置は決めていない数                                                                                                |
| `coin-layout.ts`（63）                         | 柱の数と高さ、傾いた山、散らばり、立てかけた金貨の割合、チップの額面と山の数の境目、揺らぎの種と幅と向き | 上の `coin-layout.ts` の 20 と同じく、冒頭の説明 1〜4 が決めていない数。mutator の壊し方のほうが多い（`*` → `/`、繰り返しの回数、種の文字）                                               |

### `oracle-gaps` と比べて

- **同じ種類の問いを指した:** 同じ値のときの選び方の `>` と `>=`（`room-machine.ts`。`oracle-gaps` は1曲の増減、mutator は最高配当）、金貨の山の決めていない数（`coin-layout.ts`）。どちらも決まっていない約束で、テストを足しても落とせない。
- **mutator だけが見つけた:** オラクルの持ち主でないファイル（`atoms.ts`、`shared/`、`pass.ts`、`log.server.ts`、`common.server.ts`、`components/team.ts`）の抜け。端末の状態にはオラクルがないので、`oracle-gaps` では測れない。オラクルの持ち主の中では、`room-machine.ts:124` の「流した曲は歌手ごと」（テストのデータセットには、歌手をまたいで同じ ID の曲がなかった）と、`room-core.ts` の保存の版の確かめが `restoreActor` と重なっていること。
- **`oracle-gaps` だけが断った:** `chip-layout.ts` の 25 の生き残りの行を、`oracle-gaps` はほとんど計算の量の法則（bounded work。`chip-layout.ts` の 250 のうち 103 を最初に断った）で断っていて、出力の約束では断っていない。mutator には計算の量を見る仕組みがない。`*` → `/` のような壊し方は `oracle-gaps` にない。
- **`oracle-gaps` で終わらなかった2つ**（`chip-layout.ts:152` の両替の `return false` → `true`、`194` の `&&` → `||`）は、mutator では呼ばれた回数の上限で止め、落ちた（Killed）に数える。
- 壊し方の数が違う（`chip-layout.ts` で mutator 293、`oracle-gaps` 250）。mutator は型の合わない 71 を流さない。
- 2つは代わりにならない。オラクルの持ち主の6つのファイルの約束は `oracle-gaps` で、ほかのファイルと、変えたところの抜けは mutator で見る。

## 限界

- 生成する履歴の数は、ふだんの `vp test` で決めた数（ルーム 40、ルームの核 40、チップ 60、金貨 100）。重い試しは `ORACLE_RUNS_MULTIPLIER` で増やす。
- 端末の状態（`src/client/atoms.ts`）のオラクルはまだない（ふつうのテストは mutator で測った）。
- mutator は workerd の中のテストを流せないので、Worker の入口と、画面でだけ動くコード（演出、つなぎ方）は測れていない。
- オラクルの ESLint の規則（`@tanstack/eslint-plugin-oracles`）は入れていない。このリポジトリの lint は oxlint で ESLint がなく、型検査も tsrs（TypeScript 7）なので、ESLint と @typescript-eslint を足すことになるため。
- 金貨の山の見た目の決めごと（上の表）と、データセットが入れ替わったときの扱いは、決まるまで生き残りとして残る。
