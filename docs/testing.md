# テスト

テストの書き方（モックを使わない古典派のテスト、AAA、入力に対する出力だけを見ること）と、コミットとプッシュのフック（hk）と CI で流す検査、テストの強さの測り方（オラクルと抜けの検査）。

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
| 画面の撮影（VRT）の局面              | `e2e/fake-server.ts` の `viewOf`                       | 基準の画像を1画素も変えないため、固定のデータセットと決まった局面のまま残す（偽のサーバーが流す）                                                                                                                                     |

### 外の境界の偽物

| 偽物                                            | どこ                          | 代わりにするもの                                                             | 振る舞い                                                                                                                                                                                           |
| ----------------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FakeClock`                                     | `test/fakes.ts`               | `Date.now`（RoomCore の `now`）                                              | `now` を書き換えて時間を進める。始まりは 1,000,000                                                                                                                                                 |
| 連番の ID                                       | `test/fakes.ts`（`roomDeps`） | `crypto.randomUUID`（RoomCore の `newId`）                                   | `id1`、`id2`、… を返す。参加するたびに `memberId` と `token` に続けて2つ使う（最初の参加は `id1` と `id2`）                                                                                        |
| `roomDeps(datasets)`                            | `test/fakes.ts`               | RoomCore の外の境界（`RoomCoreDeps`）                                        | 偽の時計と連番の ID を付けた deps。オラクル（`test/oracles/room-model.ts`）も同じものを使う                                                                                                        |
| `captureConsole(act)`                           | `test/fakes.ts`               | ログの出口（`console` の log、warn、error。Workers Logs が拾うもの）         | `act` のあいだだけ console を差し替え、出した行を `{ level, entry }` の並びで返す。終わったら（投げても）本物に戻す                                                                                |
| `FakeRateLimiter`                               | `test/fakes.ts`               | Workers の Rate Limiting バインディング（`RateLimit`）                       | キーごとに `allowance` 回まで通す。`down` で、バインディングの障害のように投げる                                                                                                                   |
| `FakeScene`                                     | `test/fakes.ts`               | 演出の描き手（PixiJS の canvas。`Scene`）                                    | 届いた指示（`play`、`finish`、`destroy`）を `commands` に順に残す。`end()` で描き終わり（context lost）を知らせる。`fails` に挙げた指示で投げる                                                    |
| `FakeStorage`、`withLocalStorage(storage, act)` | `test/fakes.ts`               | 端末の保存先（`localStorage`。Node にはない）                                | メモリに置き、置いたものは `items` で見える。`blocked` で、保存を切った端末のように触るたびに SecurityError を投げる。`withLocalStorage` は `act` のあいだだけ置き、終わったら（投げても）戻す     |
| `FakeTimers`                                    | `test/fakes.ts`               | タイマー（`setTimeout`。room-link.ts の `after`）                            | `advance(ms)` で時間を進め、来たタイマーを来た順に呼ぶ。返す関数で取り消す                                                                                                                         |
| `FakeSocket`                                    | `test/fakes.ts`               | ルームの WebSocket（PartySocket の `send`、`reconnect`、`close`）            | 送った文字、つなぎ直した回数、閉じた回数を覚える                                                                                                                                                   |
| `FakeStage`                                     | `test/fakes.ts`               | 演出の canvas（stage.ts の `openStage`。WebGL）                              | PixiJS の入れ物（Container、ParticleContainer）だけを持つ。演出の中身は `parts` に残り、テストが `parts.step(ms, slow)` でコマを進める                                                             |
| `FakeFrames`                                    | `test/fakes.ts`               | `requestAnimationFrame`、`cancelAnimationFrame`（frames.ts の `FrameClock`） | 頼まれたコマを `draw(now)` で描く。取り消したコマは描かない                                                                                                                                        |
| `FakePage`、`withPage(page, act)`               | `test/fakes.ts`               | 画面（`document` の visibilitychange、`window` の pointerdown）              | `hide`、`show`、`tap` でイベントを送る。`listening` で、付いている受け手の数（種類、受け手、capture の組）が見える。`withPage` は `act` のあいだだけ globalThis に置き、終わったら（投げても）戻す |
| `FakeNetwork`、`Terminal`                       | `test/fixtures.ts`            | 端末とルームのあいだの WebSocket（`room.server.ts` と `session.ts` の配線）  | 本物の RoomCore と、つないだ端末の本物の store をつなぐ（下の「端末のテスト」）                                                                                                                    |
| `meterStorage(code)`                            | `test/worker/party.test.ts`   | Durable Object の保存先（`storage.kv.put`）                                  | 書いた回数（無料枠の1日10万行に数える外への出力）を数える。`fail` で、書けなかったこと（rows written limit）にして投げる                                                                           |
| `fakeRoom(view)`（fixture）                     | `e2e/fake-server.ts`          | ブラウザから見たルームの WebSocket（`page.routeWebSocket`）                  | 部屋番号 1234 の参加証を置き、データセットと局面を1つ送る。返す `push(view)` で、あとから局面をもう1つ送れる                                                                                       |
| `page.route`                                    | e2e の各テスト                | 絵などの取りに行くもの                                                       | 届かないことにする（`route.abort()`）。演出の絵が読めない端末を作る                                                                                                                                |
| `Line`（`party.joinOnLine`）                    | `e2e/line.ts`                 | 端末と本物のルームのあいだの回線（`page.routeWebSocket` と `setOffline`）    | ふだんは開発サーバーの本物のルームへそのまま通す。`cut` で切れたことにし、`restore` で戻す（端末はオンラインに戻ったことを知ってつなぎ直す）                                                       |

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

### e2e（Playwright）

`e2e/` にあり、`vp test` では流れない。開発サーバー（`vp dev`）をポート 5175 で立てて、本物の Chromium で流す（手元で別の開発サーバーを動かしたままでよい。ポートは `E2E_PORT` で変えられる）。

```sh
pnpm e2e                 # 全部（3つのグループ）
pnpm e2e:flows           # グループを1つだけ（e2e:effects、e2e:vrt も同じ）
pnpm vrt                 # = pnpm e2e:vrt（見た目の回帰テスト。docs/visual-regression.md）
pnpm e2e --workers=2     # 並べる数を変える（既定はコア数だけ）
pnpm e2e:flows --trace=on  # 操作の記録を取る（手元の既定では取らない。CI では落ちたテストの分を残す）
```

#### e2e に置くもの

e2e に置くのは、本物のブラウザと本物の開発サーバー（Worker と Durable Object、本物の WebSocket、本物の経路、本物の WebGL の canvas）でしか見えない、層と層のつなぎで、壊れたらゲームが遊べなくなるものだけ。ルールと局面の決めごと、端末の状態は Vitest に置く。Vitest では、本物の `RoomCore` と本物の Jotai の store を偽の WebSocket（`test/fixtures.ts` の `FakeNetwork`、`Terminal`）でつなぎ、何台かの端末を同時に動かせる（`test/atoms.test.ts`、`test/room-core.test.ts`）。経路は本物の経路の表（`test/worker/router.test.ts`、`test/room-url.test.ts`）、ルームの入口は workerd の中（`test/worker/party.test.ts`）で確かめる。

| グループ  | ディレクトリ   | テスト | 確かめること                                                                                                                                                                                                                                                                                                                                                                   | サーバー                                      |
| --------- | -------------- | -----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| `flows`   | `e2e/flows/`   |      2 | `game.spec.ts`: 遊べることの通し。3台（司会者と参加者2人）で、作る（ゲーム設定の画面）→ トップで部屋番号を打って参加 / ルームの URL から参加 → 開始 → 賭け（司会者の盤面に届く）→ 本物の時計の締め切り → 開示 → 次の曲 → 終了 → 最終結果 → もう一度遊ぶ、を1つのルームで続けて通す（`test.step` で区切る）。`reconnect.spec.ts`: 本物の WebSocket が切れて戻ったときの追いつき | 本物のルーム（開発サーバーの Durable Object） |
| `effects` | `e2e/effects/` |      1 | 結果発表の当たりの演出を本物の PixiJS（WebGL）で canvas に描き、早送りして片付け、残高が増えたあとの額で終わる。このファイルだけ動きを許す（`test.use` で `reducedMotion: "no-preference"`）                                                                                                                                                                                   | 偽物                                          |
| `vrt`     | `e2e/vrt/`     |     27 | 見た目の回帰テスト（`docs/visual-regression.md`）                                                                                                                                                                                                                                                                                                                              | 偽物                                          |

締め切りは本物のルームの時計で来る（制限時間 15秒 + 猶予 3秒）。前は、ゲームの流れのテストがそれぞれ新しいルームを作り、締め切りを待つテストが2つあった。通しを1つにして、締め切りを待つのを1回にした。

#### Vitest へ移したもの（2026-12-06）

e2e が確かめていたことのうち、ルールと端末の状態は、次の Vitest のテストが確かめる（★は、このとき足したテスト）。

| 前の e2e のテスト                                                                          | どうしたか                                         | 確かめる Vitest のテスト                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `navigation`: 4桁の数字でない部屋番号は「ルームが見つかりません」                          | 消した                                             | `test/worker/router.test.ts`「4桁の数字でない部屋番号は、ルームの経路の「見つかりません」で止まる」、`test/room-url.test.ts`「4桁の数字でなければ notFound を投げる」                                                                                           |
| `navigation`: `?perf=` の4つ（1、0、abc、なし）                                            | 消した                                             | `test/worker/router.test.ts`「?perf=1 のときだけ search の perf が 1 になる」「perf のほかの値や崩れた値は捨て、経路をエラーにしない」、`test/room-url.test.ts` の `RoomSearchSchema`                                                                           |
| `navigation`: トップで部屋番号を打ち、4桁がそろったときに1回だけのぞいて、参加の画面に入る | 通しに入れた（はなこ）。のぞく決めごとは Vitest へ | ★`test/room-url.test.ts` の `typeRoomCode`（全角を半角に、数字だけ4桁まで。4桁に変わったときだけのぞく。トップの入力から関数に出した）                                                                                                                          |
| `navigation`: 参加の画面でニックネームとチームを選ぶとロビーに入る                         | 通しに入れた（じろう）                             | -                                                                                                                                                                                                                                                               |
| `effects`: 演出の絵を読み込めなければ canvas を作らない                                    | 消した                                             | `test/effects.test.ts`「読み込めない（WebGL がないなど）ときは、演出なしで終わりの形にする」                                                                                                                                                                    |
| `flows`: 2人が参加し、ロビーに作るときに選んだ設定が出る                                   | 通しに入れた                                       | -                                                                                                                                                                                                                                                               |
| `flows`: 司会者がチームを追加すると参加者のロビーにも増える                                | 消した                                             | `test/atoms.test.ts`「チームが増えたら、チームの並びが変わる」、`test/room-core.test.ts`「ロビーでチームを足せるのは8チームまでで…」、`test/worker/party.test.ts`「司会者の操作は全員に局面を配り…」                                                            |
| `flows`: デモで参加者が置いたチップが司会者の盤面に積まれる                                | 消した                                             | ★`test/atoms.test.ts`「参加者が練習の盤面に置いたチップは、司会者の端末のそのカードにも積む」、`test/room-core.test.ts`「デモの賭けは練習用のコインで置いて全員に知らせ、本番は変えない」                                                                       |
| `flows`: デモの答えを開示すると参加者に練習の答えが出る                                    | 消した                                             | ★`test/atoms.test.ts`「司会者がデモの答えを開示すると、参加者の端末にも練習の結果を出す」、`test/room-core.test.ts`「デモの開示で練習のコインを払い戻し…」                                                                                                      |
| `flows`: 司会者がデモを終えると参加者はロビーに戻る                                        | 消した                                             | ★`test/atoms.test.ts`「司会者がデモを終えると、参加者の端末はデモを開いたロビーに戻る」、`test/room-core.test.ts`「デモを終えると本番に戻り…」                                                                                                                  |
| `flows`: 置いたチップを取り消すと手持ちに戻り、司会者の盤面からも消える                    | 消した                                             | `test/atoms.test.ts`「取り消しを受け付けた返事が届いたら、カードから外して残高に戻す」、★「ほかのチームの人が取り消したチップは、そのカードから外し、そのチームの残高を戻す」、`test/room-core.test.ts`「自分の端末のチップを外すと、全員に知らせて残高を戻す」 |
| `flows`: 締め切りのあとに開示するとラウンド1の結果、次の曲、終了で最終結果、もう一度遊ぶ   | 通しに入れた（4つを1つのルームで）                 | -                                                                                                                                                                                                                                                               |

ブラウザの外では確かめられず、e2e にも残さなかったもの（どれも、壊れてもゲームは遊べる）:

- 「ルームが見つかりません」の画面の文字とトップへ戻るリンク（経路が「見つかりません」で止まることは Vitest で確かめる。画面は JSX をそのまま出すだけ）。
- `?perf=1` で計測の表示が出ること（経路が `perf` を読むことは Vitest で確かめる。表示は `docs/performance.md` の計測の道具）。
- トップの先読みのあと、参加するで経路の作り置きを使い、ルームを2回のぞかないこと（TanStack Router の先読みの作り置き）。
- 演出の絵を読み込めないとき、canvas と WebGL の context を作らないこと（`src/client/effects/stage.ts` が絵を先に読む順。読み込めないときに演出なしで終わりの形にすることは Vitest で確かめる）。
- デモの画面の文字（「練習」の札、「練習の答えです」）と、取り消しボタンと手持ちの表示。どれも Vitest の atoms が出す値をそのまま描く。

#### 書き方

グループ（ディレクトリ。`pnpm e2e:<グループ>` はディレクトリで絞る）。Playwright の project にはしない。project が変わるとワーカー（ブラウザ）を立て直すので、全部を流すと6秒ほど遅くなった。

- テストは `e2e/fixtures.ts` の `test` と `expect` を使う。fixture は3つ。`phone`（テストの `page` を1台の端末として、画面の Page Object をまとめたもの）、`fakeRoom(view)`（偽のサーバーにつなぐ）、`party`（本物のルームに別々の端末でつなぐ。端末はテストの終わりに閉じる）。
- 画面を探す書き方（locator）と、利用者の操作（参加する、チップを置く、司会者の操作）は Page Object（`e2e/pages/`）に置き、テストには書かない。Page Object は確かめない（`expect` を持たない）。持つのは、画面が操作を受けられるまでの待ち（`waitFor`）だけ。確かめるのはテストで、役割（role）と見える文字で探した locator を使う。
- 決まった時間は待たない（`waitForTimeout` を使わない）。待つのは画面に見えるもの（局面の見出し、残り時間、「BET受付終了」）。締め切りは本物のルームの時計で来るので、待つときは `expect`（既定で5秒まで）ではなく `waitFor()`（テストの時間まで）を使う。`flows` は1つのテストに90秒とる（各ファイルの `test.describe.configure`）。
- AAA は Vitest のテストと同じ。前の局面まで進める操作（ゲームを始める、BETスタートまで）は Arrange に置く（`e2e/flows/steps.ts`）。通しのテストは、局面ごとの `test.step` の中で Act と Assert を分ける（前の step の終わりの局面が、次の step の Arrange になる）。
- テストはどれもほかのテストと何も分け合わない。偽のサーバーはテストごとのページにつなぎ、本物のルームはテストごとに作る。だから `fullyParallel` で、ファイルの中のテストも同時に流せる。

| Page Object など              | ファイル                     | 持つもの                                                                                                                               |
| ----------------------------- | ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `HomePage`                    | `e2e/pages/home-page.ts`     | トップ。部屋番号の欄、参加するボタン。`open`（読み込みが落ち着くまで待つ）、`type`                                                     |
| `NewRoomPage`                 | `e2e/pages/new-room-page.ts` | ゲーム設定。`choose`（「制限時間」の「15秒」など）、`createRoom`（部屋番号を返す）                                                     |
| `EntrancePage`                | `e2e/pages/entrance-page.ts` | ルームの入口。`open`、`joinAs(ニックネーム, チーム)`                                                                                   |
| `RoomPage`                    | `e2e/pages/room-page.ts`     | ルームの画面。上の帯（残り時間、つなぎ直し、自チームの残高、ラウンド）、ロビー、盤面（カード、受付終了）、結果。`bet(額, 何枚目)` など |
| `HostSheet`                   | `e2e/pages/host-sheet.ts`    | 司会者モードのシートと確認ダイアログ。`press`、`pressAndConfirm`、`pickArtist`、`playNextSong`                                         |
| `Phone`                       | `e2e/pages/phone.ts`         | 1台の端末（ページ）と、その上の画面の5つ                                                                                               |
| `Party`                       | `e2e/party.ts`               | 本物のルームに端末をつなぐ。`phone`、`host`（作って参加し、司会者モードをオン）、`join`、`joinOnLine`                                  |
| `Line`                        | `e2e/line.ts`                | 端末と本物のルームのあいだの回線（上の「外の境界の偽物」）                                                                             |
| `viewOf`、`serveRoom`、`CODE` | `e2e/fake-server.ts`         | 偽のサーバーと、それが流す決まった局面                                                                                                 |

#### 時間

4コアの開発用コンテナ、手元の Chromium、コア数だけ並べる。開発サーバーの立ち上げを含む。

| 流したもの                        | 前（20 + 27）               | いま（3 + 27） |
| --------------------------------- | --------------------------- | -------------- |
| 全部                              | 73〜76秒                    | 39〜41秒       |
| `effects`、`flows`（CI の `e2e`） | 58秒（`navigation` を含む） | 37〜41秒       |
| `effects` だけ                    | 11〜18秒                    | 13秒           |
| `flows` だけ                      | 46〜53秒                    | 37秒           |
| `vrt` だけ                        | 33〜35秒                    | 26秒           |

`flows` の時間は、ほとんど通しのテスト（約30秒）。そのうち約18秒は締め切りを本物の時計で待つ時間で、並べてもこれより短くはならない。

CI（`.github/workflows/ci.yml`）では `effects`、`flows` を `e2e` のジョブで止める検査として流し、`vrt` は別のジョブで止めずに流す（`docs/visual-regression.md`）。どちらも Playwright の公式のイメージ（`mcr.microsoft.com/playwright:v1.63.0-noble`。`@playwright/test` と同じ版。digest で固定）の中で流し、落ちたら HTML の報告と `test-results`（trace、画面）を成果物に上げる。

- `e2e` のジョブには、テストを何台に分けるか（`--shard`）の行列がある（いまは `["1/1"]`）。分けると1台ごとに準備（checkout、依存、イメージ）が1〜2分かかるので、1台で流すテストの時間がその2〜3倍（3〜4分）を超えるか、`e2e` が CI でいちばん長いジョブになったら分ける。いまの e2e は3つのテストで、いちばん長い通しのテスト（約30秒）より短くはならないので、分けても速くならない。
- 1つのジョブの中で `&` で並べることはしない。検査を同時に流すと、ビルドの出力（`.cloudflare/`）を取り合って `cf deploy --dry-run` が出力を見つけられなかった（手元で3回とも）。並べるのはジョブの単位にした（`static`、`react-doctor`、`jactionlint`、`unit`、`build`、`e2e`、`vrt`）。

## コミットとプッシュのフック（hk）と CI

Git のフックは [hk](https://hk.jdx.dev)（jdx の、Pkl で書くフックの道具）で流す。設定は `hk.pkl`。knip と mutator は CI では流さず、このフックだけで流す。

### 入れ方

```sh
mise install   # mise.toml の hk 2.15.0 と jactionlint 2.7.0 を入れる
pnpm install   # prepare（scripts/install-hooks.ts）が hk install を流す
```

- mise がなければ、`cargo install hk --version 2.15.0 --locked` と `go install github.com/jdx/jactionlint/v2/cmd/jactionlint@v2.7.0` でもよい（開発用のコンテナではこの2つで入れて確かめた）。hk は Pkl を自分で読むので、`pkl` の CLI は要らない。`hk.pkl` の `amends` の package も hk 2.15.0 の中にあり、取りに行かない。
- `prepare` は hk がない、環境変数 `CI` がある、`HK=0` のときは何もせず、`hk install` が失敗しても `pnpm install` を止めない（CI の Playwright のイメージの中でも何もしない）。hk をあとから入れたら `hk install` を流す。mise をシェルで有効にしていないなら `hk install --mise`（フックを `mise x` で流す）。
- Git 2.54 からは `.git/config` の `hook.*` に、それより古い Git では `.git/hooks/` にフックを置く。
- jactionlint は `run:` のシェルを shellcheck があれば検査する。mise.toml には入れていないので、手元に shellcheck がなければそこだけ CI（イメージに入っている）で見る。

### どのフックで何が流れるか

| フック                       | 段             | 対象のファイル                                         | すること                                                                                                                                             |
| ---------------------------- | -------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pre-commit`                 | `vp-check`     | stage した、oxfmt と oxlint が読むファイル             | `vp check --fix`（書式と lint）。直せるものは直して stage し直す。直せないものがあれば止める                                                         |
|                              | `types`        | JS と TS、`tsconfig.json`、`package.json`              | `vp check --no-fmt --no-lint`（tsrs で全体の型）。1つのファイルの変更でほかのファイルが壊れるので、全体を見る                                        |
|                              | `knip`         | JS と TS、`package.json`、`knip.jsonc`                 | `knip`（全体）                                                                                                                                       |
|                              | `react-doctor` | JS と TS、`doctor.config.jsonc`                        | `vp run doctor --staged`（stage したファイルだけ）                                                                                                   |
|                              | `jactionlint`  | `.github/workflows/*`、`.github/actions/**/action.yml` | `jactionlint --strict-exit`（CI と同じく、知らせでも止める）。直せるものは直す                                                                       |
|                              | `mutator`      | `src/**/*.ts`、`test/**/*.ts`、`mutator.*.json`        | ほかの段が終わってから、`mutator --since HEAD --time-budget 45 --fail-on-survived`。stage した差分の壊し方だけ                                       |
| `pre-push`                   | `vp-test`      | JS と TS、`src/**`、`test/**`、`package.json`、ロック  | `vp test`                                                                                                                                            |
|                              | `mutator`      | `pre-commit` と同じ                                    | `vp-test` のあとで、`mutator --since <送る範囲の始まり> --time-budget 240 --fail-on-survived`。始まりはリモートにある先頭（新しいブランチなら main） |
| `hk check`、`hk fix`（手で） | -              | 変えたファイル（`--all` で全部）                       | `pre-commit` の段から mutator を除いたもの。React Doctor は全体を見る                                                                                |

- どのフックも、stage していない変更とまだ git に入れていないファイルを一度外して（`stash`）、コミットする中身だけを見る。
- mutator は `.mutator/` の作り置きを使う。時間切れ（45 秒、240 秒）のあとは新しい壊し方を始めず、残りは Pending のまま次に回す（Pending では止めない）。生き残り（Survived）が1つでもあれば止める。`mutator.accepted.json` で受け入れた壊し方は Ignored になり、数えない。
- 全部を見るのは前と同じく手で `vp run test:mutation`（`mutator --since main`）。

### 時間（4コアの開発用コンテナ、2026-12-06）

| 流したもの                                              | 流れた段                                                 | 時間                                                                      | 結果        |
| ------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------- | ----------- |
| 文書だけのコミット（`docs/testing.md`）                 | `vp-check`                                               | 4.9〜5.1 秒                                                               | 通る        |
| ワークフローのコミット（`ci.yml`、`action.yml`）        | `vp-check`、`jactionlint`                                | 5.2 秒                                                                    | 通る        |
| 設定とスクリプトのコミット（5 ファイル、TS を含む）     | `vp-check`、`types`、`knip`、`react-doctor`              | 12.6 秒                                                                   | 通る        |
| `src` の1ファイル（`coin-layout.ts` の1行。壊し方 4）   | 上の4つ + `mutator`                                      | 36.0 秒（mutator 23.4 秒。テストの流れ方の取り直しを含む）、2回目 16.7 秒 | 通る        |
| lint の誤り（使わない変数）                             | `vp-check` で止まる                                      | 3.9 秒                                                                    | 止まる（1） |
| 新しい生き残り（届かない `if`）                         | `mutator` で止まる（Survived 2）                         | 23.4 秒                                                                   | 止まる（2） |
| 上の2つを `mutator accept` したあと                     | `mutator`（Ignored 2）                                   | 15.2 秒                                                                   | 通る        |
| 書き誤ったワークフロー（`branches` を `branch`）        | `jactionlint` で止まる                                   | 5.1 秒                                                                    | 止まる（1） |
| プッシュ（`src` と `test` を変えていない3つのコミット） | `vp-test`                                                | 24.3 秒                                                                   | 通る        |
| プッシュ（`src` の2ファイルとテストを変えた範囲）       | `vp-test`、`mutator`（壊し方 13、7.9 秒）                | 32.4 秒                                                                   | 通る        |
| `hk check --all`                                        | `pre-commit` の段（mutator を除く）、React Doctor の全体 | 38.0 秒（React Doctor の作り置きがあれば 6 秒）                           | 通る        |

分け方の理由:

- コミットは数秒から数十秒に収める。`vp test`（26 秒）は毎回のコミットには長いので `pre-push` に置いた。CI の `unit` でも流す。
- mutator はコミットのたびに流し、変えたところの抜けをその場で見つける。作り置きがあれば小さなコミットの壊し方は 8〜25 秒で流れ終わる。差分が大きいときに止まらないよう 45 秒で切り、残りはプッシュ（240 秒）と手で流す。前に CI で流していた `--since origin/<base>` は作り置きなしで 8 分半かかった。
- 型は全体を見る。`vp check <ファイル>` は、渡したファイルの中の誤りしか出さない（関数の引数を足したとき、ファイルを渡すと 1 件、全体では呼び出し側の 19 件）。全体でも 2〜4 秒で終わる。
- React Doctor の全体は作り置きなしで 41 秒かかるので、コミットでは stage したファイルだけ（1.7 秒）を見て、全体は CI で見る。

### 飛ばし方

- フックの全部: `git commit --no-verify`、`git push --no-verify`、または `HK=0 git commit ...`。
- 1つの段: `HK_SKIP_STEPS=mutator git commit ...`（`,` で並べられる）。1つのフック: `HK_SKIP_HOOK=pre-push git push`。
- knip と mutator は CI で流さないので、飛ばしたら後で `hk check --all` と `vp run test:mutation` を流す。

### CI で流すもの、フックだけで流すもの

| 検査                                              | CI（`.github/workflows/ci.yml`）                                                                                            | フック                                              |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| 書式、lint、型（`vp check`。oxfmt、oxlint、tsrs） | `static`                                                                                                                    | `pre-commit`                                        |
| React Doctor                                      | `react-doctor`（公式のアクション `millionco/react-doctor`。全体を見て、警告でも止める。止めるのはプルリクエストのときだけ） | `pre-commit`（stage した分）、`hk check`            |
| ワークフロー（jactionlint）                       | `jactionlint`（公式のイメージ `ghcr.io/jdx/jactionlint:2.7.0` を digest で固定。知らせでも止める）                          | `pre-commit`                                        |
| 単体テスト、Worker のテスト（`vp test`）          | `unit`                                                                                                                      | `pre-push`                                          |
| ビルドとデプロイの中身の確認                      | `build`                                                                                                                     | -                                                   |
| e2e、VRT                                          | `e2e`、`vrt`                                                                                                                | -                                                   |
| 使っていないファイル、export、依存（knip）        | -                                                                                                                           | `pre-commit`、`hk check`                            |
| ミューテーションテスト（mutator）                 | -                                                                                                                           | `pre-commit`（45 秒まで）、`pre-push`（240 秒まで） |

- React Doctor のジョブは `react-doctor ci install` が書く形（公式のアクション）を、警告でも止める（`blocking: warning`）、全体を見る（`scope: full`）、プルリクエストへコメントもステータスも書かない、にして入れた。書き込まないので権限は `contents: read` だけ。アクションは依存に入っている react-doctor（`package.json` の版）を流す。main への push では見つかっても止めない（アクションの決まり。結果はジョブの概要に出る）。点数、共有リンク、依存の採点は `doctor.config.jsonc` で、利用状況の送信は `REACT_DOCTOR_NO_TELEMETRY` で切っている。
- jactionlint は CI では hk を通さずにイメージで直接流す。CI に要るのは jactionlint だけで、hk を入れる手間が増えるだけだから。イメージには shellcheck と pyflakes が入っていて、`run:` のシェルも見る。
- 外のアクションは commit で、イメージは digest で固定している（jactionlint の `unpinned-uses`、`unpinned-images`）。checkout は認証情報を残さない（`persist-credentials: false`）。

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

| ファイル                                          | 持ち主                                                                 | 法則                                                                                                                                                                                                                                                                               |
| ------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `room.oracle.test.ts`（モデルは `room-model.ts`） | `room-ledger.ts`、`room-machine.ts`、`demo-machine.ts`、`room-core.ts` | 賭けの返事（宛先と理由）、残高と賭け（置く、外す、開示、中断、取り消し、救済、開始、デモ）、残高は負にならない、進行（局面、版番号、設定、チーム、名前、歌手、曲、締切、アラーム、答え、デモ、peek、知らない ID からの操作）、最終結果（同じ値なら先の曲）                         |
| `room-core.oracle.test.ts`                        | `room-core.ts`                                                         | 戻しても同じ（どこで保存から戻しても、そのあとの返事、view、保存が同じ）、変わったときだけ書く（dirty でないときの保存は置いてある保存と同じ）、断りと入口（refuse、合言葉、部屋番号の使用中、満員、始まってからの参加、戻せない保存、データセット）                               |
| `chip-layout.oracle.test.ts`                      | `chip-layout.ts`                                                       | 帯に収まる、見せる額と返事待ち、両替は持ち分を超えたときだけ、小さな揺らぎ、置き足しても前の絵は動かない、大きい額ほど見た目の量が多い、同じ入力と行き先、先頭のチームと散らすものと名前と描く順                                                                                   |
| `coin-layout.oracle.test.ts`                      | `coin-layout.ts`                                                       | 空と収まる、大きいほど高く多い（散らばりも広がる）、描く順とチップの形、柱と散らばりとチップ（物の形、端の柱2〜3本、内側の傾いた低い山、寝た金貨と立てかけた金貨、手前のチップの山の数）、数と揺らぎの幅（冒頭の説明に書いた、柱、傾いた山、金貨、チップの山の数と位置と傾きの幅） |

ルームのモデルは要件定義書とデザインドックから書いた純粋なステップ関数で、実装を読み込まない。テストのデータセット（`test/datasets.ts`）に、オラクルだけで歌手C（2曲の答えのワードが同じオッズ）を足している。最終結果の「同じ値なら先の曲」を通すため。

`test/model/` の @xstate/test のモデルのテストはそのまま残した。`oracle-gaps` はふつうのテストを情報として流すだけで、壊し方の判定には使わない。

### 流し方

| コマンド                                                                              | すること                                                                                                                                                                                      | 時間（4コア） |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `vp test`                                                                             | オラクルを含む全部のテスト。オラクルは決まった seed 20261206 と、毎回変わる seed の2本ずつ流れる                                                                                              | 約 27 秒      |
| `ORACLE_RUNS_MULTIPLIER=10 vp test run --config vitest.oracle.config.ts test/oracles` | 生成する履歴を10倍にした重い試し（手元で、法則やモデルを変えたとき）                                                                                                                          | 約 48 秒      |
| `vp run gaps`（`pnpm gaps`）                                                          | 6つのファイルを壊して、オラクルが断るかを全部確かめる。`--seed 1` でオラクルの「毎回変わる seed」を固定（`ORACLE_SEED`）、`--out <dir>` で結果の置き場所、`--only <id,id>` で選んだ壊し方だけ | 約 65〜105 分 |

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

#### mutator の作業のあと（2026-12-06、`--seed 1`、いまの HEAD）

断った数 1221 / 全部 1226（99.6%）、生き残り 5（結果は作業用の置き場の `oracles-partd/`（チップと金貨、1444 秒）と `oracles-partd-room/`（ルームの4つ、4721 秒））。

| ファイル          | 断った / 全部 | 点     | 生き残り                                      |
| ----------------- | ------------- | ------ | --------------------------------------------- |
| `room-ledger.ts`  | 54 / 54       | 100.0% | なし                                          |
| `room-machine.ts` | 358 / 359     | 99.7%  | not-infected 1                                |
| `demo-machine.ts` | 53 / 53       | 100.0% | なし                                          |
| `room-core.ts`    | 389 / 391     | 99.5%  | branch-never-taken 2                          |
| `chip-layout.ts`  | 252 / 254     | 99.2%  | indeterminate 2                               |
| `coin-layout.ts`  | 115 / 115     | 100.0% | なし（前は not-judged 20）                    |
| 合計              | 1221 / 1226   | 99.6%  | 5（前の 1196 / 1221、97.9%、25 から上がった） |

- 上がった分は `coin-layout.ts` の 20。金貨の山のオラクルに法則「数と揺らぎの幅」を足し、冒頭の説明に書いた数と幅（柱、傾いた山、金貨、チップの山の数、位置、傾き）を判定するようにした。そのために冒頭の説明へ数を書き足し（振る舞いは変えていない）、傾いた山の金貨は「2〜5 枚（揺らぎがちょうど 1 なら 6 枚）」と、反例で見つかった本当の範囲に直した。
- 全部の数が 5 増えたのは、lint を厳しくしたときにソースを書き換えたから（`chip-layout.ts` 250 → 254、`room-core.ts` 390 → 391）。ルームの4つのファイルの断った数と生き残りは変わらない。
- `room-machine.ts:66` の最高配当の `>` → `>=` は、オラクルでは計算の量の法則（bounded work）だけが断る（出力の法則では断らない）。mutator では生き残る（下の「残っている生き残り」）。

#### 残っている生き残り

| 場所                      | 壊し方                                                                     | 種類               | 残す理由                                                                                                        |
| ------------------------- | -------------------------------------------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------- |
| `room-machine.ts:72`      | 1曲の増減の `>` → `>=`                                                     | not-infected       | 同じ曲の中で同じ増減のチームが並んだときの選び方は決まっていない（法則で許している）。増減 0 は最終結果に出ない |
| `room-core.ts:323`、`328` | 「受け付けた賭けが見つからない」「取り消した賭けが見つからない」で投げる枝 | branch-never-taken | 受け付けたなら必ずあるので本番では入らない、型のための守り                                                      |
| `chip-layout.ts:156`      | 両替の最後の `return false` → `true`                                       | indeterminate      | 両替の繰り返しが止まらない。止まらない壊し方は法則では断れない（道具の決まり）                                  |
| `chip-layout.ts:203`      | `shownCount(...) > ... && colourUp(...)` の `&&` → `\|\|`                  | indeterminate      | 同じ                                                                                                            |

前の回に残っていた `room-machine.ts:77` の `?.`（データセットにないワード）は、lint に合わせて書き換えたときにその行がなくなった。金貨の山の 20 は、上の法則で断るようになった。説明 1 の「奥の柱ほど高い」は、揺らぎのせいで約 0.12% の入力で成り立たないので、いまも法則にしていない（柱ごとの枚数の幅は法則にした）。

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

|                  | `oracle-gaps`（`vp run gaps`）                 | mutator（`vp run test:mutation`）                                                                            |
| ---------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 判定に使うテスト | オラクルだけ（ふつうのテストは情報として流す） | Node で流すテストの全部（オラクルも、ふつうのテストも、モデルのテストも）                                    |
| 壊すファイル     | オラクルの持ち主の6つ                          | `src/**/*.ts` から、workerd かブラウザの中でしか動かない入口とつなぎを除いたもの（下の「壊さないファイル」） |
| 計算の量         | `work` の法則で、計算が増える壊し方も断る      | 見ない。出力が同じなら生き残る                                                                               |
| 壊し方           | 道具の壊し方。型の合わないものも流す           | Stryker と同じ種類。型の合わない壊し方は TypeScript で先に外す（`CompileError`。流さない）                   |
| 生き残りの分け方 | 種類（not-judged、not-observed など）で出す    | Survived（通るテストがあるのに落ちない）と NoCoverage（どのテストも通らない）だけ                            |
| 同じ動きの壊し方 | 逃げ道はない                                   | `mutator accept <key> --reason` で理由を付けて `mutator.accepted.json` に残す（Ignored になる）              |
| 時間（4コア）    | 6つのファイルで約 65 分                        | 全部で約 35 分（作り置きなし）。2回目からは、変わったコードと、変わったテストが通るところだけ流す            |

### 壊さないファイル（`mutator.config.json` の `exclude`）

Node のテストが通れないファイル（workerd の中か、本物のブラウザの中でしか動かない）は壊さない。Node で確かめられる判断は、先に別のファイルへ分けて（振る舞いは同じ）、そちらを壊す。

| ファイル                                    | Node で動かない理由                                                                        | 確かめているもの                                                                                                                          |
| ------------------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `src/**/*.d.ts`、`src/routeTree.gen.ts`     | 型だけのファイルと、TanStack Router が作るファイル                                         | -                                                                                                                                         |
| `src/server.ts`、`src/start.ts`             | Worker の入口（TanStack Start のサーバーと、リクエストの中間処理の組み立て）               | `test/worker/`（workerd）、e2e。中間処理の判断は `common.server.ts`（`test/common.test.ts`）                                              |
| `src/server/room.server.ts`                 | Durable Object（`ctx.storage`、アラーム、休止する WebSocket）                              | `test/worker/party.test.ts`。ルールは `room-core.ts`、メッセージの枠は `flood.ts`（`test/flood.test.ts`）、ログは `log.server.ts`         |
| `src/server/party.server.ts`                | Worker の WebSocket の入口（`routePartykitRequest`、Rate Limiting のバインディング）       | `test/worker/party.test.ts`。オリジンの確かめは `common.server.ts` の `isSameOrigin`（`test/common.test.ts`）                             |
| `src/server/rooms.functions.ts`             | サーバー関数（`createServerFn`）と Durable Object の RPC                                   | `test/worker/party.test.ts`、e2e（`e2e/routing.spec.ts` の参加の流れ）                                                                    |
| `src/client/session.ts`                     | PartySocket、`document` の visibilitychange、React の Transition をつなぐだけ              | 判断は `room-link.ts`（`test/room-link.test.ts`）。つなぎは e2e（`e2e/routing.spec.ts` の参加の流れは開発サーバーの本物のルームにつなぐ） |
| `src/client/perf.ts`                        | `performance`、`requestAnimationFrame` と、`?perf=1` の画面                                | 数え方は `perf-stats.ts`（`test/perf-stats.test.ts`）。画面は `e2e/routing.spec.ts`（`?perf=1` のときだけ出す）と手で                     |
| `src/client/dom.ts`、`src/client/tokens.ts` | `matchMedia`、`getBoundingClientRect`、`getComputedStyle`                                  | e2e と VRT（演出と画面の見た目）                                                                                                          |
| `src/client/effects/stage.ts`               | WebGL の canvas（PixiJS の `Application.init`）と context lost                             | コマの進め方は `frames.ts`（`test/frames.test.ts`）、演出の中身は `FakeStage` で `hit.ts`、`winner.ts`。canvas は `e2e/effects.spec.ts`   |
| `src/client/effects/flight.ts`              | DOM の要素を Web Animations で飛ばす                                                       | e2e と VRT                                                                                                                                |
| `src/client/effects/sound.ts`               | Web Audio（`AudioContext`）でその場で音を作る                                              | 確かめていない（耳で聞くだけ）                                                                                                            |
| `src/components/clock.ts`                   | React のフック（`useState`、`useEffect` とタイマー）。Node のテストに React の描き手がない | 時計のずれの直し方は `atoms.serverNow`（`test/atoms.test.ts`）。残り時間の表示は e2e と VRT                                               |

- 前に外していた `src/components/hoards.ts`（決まった形の金貨の山）は、Node のテストが読み込めるので外さずに戻した（種類と数、key、足もとの高さ、チップの傾きの順を法則にした）。
- `hit.ts` と `winner.ts` の入口（`hitScene`、`winnerScene`）は、`openStage`（WebGL）を呼んで中身（`coinShower`、`celebration`）に渡すだけの1行で、NoCoverage として残る（ファイルは外さない）。

### 流し方

| コマンド                                         | すること                                                                                                    | 時間（4コア）                                                             |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `vp run test:mutation`（`mutator --since main`） | main からの差分にある壊し方だけ                                                                             | 作り置きなしで、2ファイルの小さな差分 57 秒、30 ファイルの差分 4 分 26 秒 |
| `vp run test:mutation:all`（`mutator`）          | `src` の全部                                                                                                | 作り置きなしで 35 分（`-j 3`）。テストを足したあとの2回目からは 6〜17 分  |
| `npx mutator --only <key> --only <key>`          | 選んだ壊し方だけ（テストを足したあとの確かめ）。key は `--reporter agent` か `--reporter json` の出力にある | 20〜30 秒                                                                 |
| `npx mutator accept <key> --reason "..."`        | 同じ動きの壊し方を `mutator.accepted.json` に残す（コミットする）                                           | -                                                                         |

- 設定は `mutator.config.json`。`vitestConfig` に `vitest.oracle.config.ts`（projects のない、Node だけの設定。`oracle-gaps` と同じ）を渡す。knip には、この設定を入口として足した（`knip.jsonc`）。
- **workerd の中のテスト（`test/worker/`）は流せない。** Worker の層を含む `vitest.config.ts` でも最初の流し（dry run）は通るが、時間切れの壊し方を流し直すときに mutator がテストの流し手を作り直すと、`@cloudflare/vitest-plugin` が `AssertionError: Message received from Worker before initialisation` で落ちる（mutator は終了コード 7）。そのため、workerd かブラウザの中でしか動かないファイルは、壊すファイルから外した（下の「壊さないファイル」）。
- 作り置き（`.mutator/snapshot.json`）と報告（`.mutator/report/`）は `.gitignore` に入れた。作り置きは include と exclude の組ごとに分かれる。
- CI では流さず、Git のフックで流す（上の「コミットとプッシュのフック（hk）と CI」）。コミットのときは stage した差分を 45 秒まで、プッシュのときは送る範囲の差分を 240 秒まで流し、生き残りがあれば止める。全部の差分は手で `vp run test:mutation`。前はプルリクエストのときだけ別の job（`mutation`）で `mutator --since origin/<base> --time-budget 480` を流していた（警告だけで止めない）が、CI でいちばん長いジョブ（8分半）だったので外した（2026-12-06）。

### 結果（2026-12-06、4コア、`-j 3`）

点は「落ちた（Killed と Timeout）÷（落ちた + Survived + NoCoverage）」で、`CompileError`（型の合わない壊し方）、`RuntimeError`（テストのファイルを読み込むところで落ちる壊し方。データセットの形の確かめなど）、`Ignored`（ログだけの行と、受け入れた壊し方）は数えない。Timeout は、止まらなくなった繰り返し（`i++` → `i--` など）で、落ちたに数える。

| 回                                                    | 点    | 落ちた | Survived | NoCoverage | 受け入れた | 壊さないファイル     |
| ----------------------------------------------------- | ----- | ------ | -------- | ---------- | ---------- | -------------------- |
| mutator を入れた時点                                  | 43.9% | -      | 265      | 1182       | 0          | 型と生成物だけ       |
| mutator の時期にテストを足したあと                    | 51.6% | -      | 90       | 1144       | 28         | 型と生成物だけ       |
| テストを寄せて lint を厳しくしたあと（下の「前」）    | 50.2% | 1313   | 126      | 1176       | 29         | 型と生成物だけ       |
| 今（Node で確かめられない入口を外し、テストを足した） | 99.7% | 1991   | 2        | 4          | 73         | 上の表の 13 ファイル |

上がった分の出どころ（正直な内訳）:

- **テストで落とした分:** 落ちた壊し方は 1313 → 1991（+678）。どれも Node のテストが落としたもの（受け入れも外しも、落ちたには数えない）。`hit.ts` 215、`winner.ts` 133、`room-link.ts` 81、`perf-stats.ts` 77、`frames.ts` 39、`coin-layout.ts` +55、`runner.ts` +19、`chip-layout.ts` +19、`hoards.ts` +18、`flood.ts` 9、`common.server.ts` +9、`log.server.ts` +4、`atoms.ts` +1（`demo.ts` は壊し方が1つ減って -1）。
- **外した分:** NoCoverage 1176 のうち 769 は、壊さないファイルにした 13 のファイルにあった（外す前の数）。ただし、そのうち `session.ts`、`perf.ts`、`stage.ts`、`room.server.ts`、`party.server.ts` の判断の部分は、先に別のファイル（`room-link.ts`、`perf-stats.ts`、`frames.ts`、`flood.ts`、`common.server.ts`）へ分けて、そちらで落としている。残りの NoCoverage 403 は、テストが通るようになって消えた。
- **受け入れた分:** 29 → 73（+44）。下の「受け入れた壊し方」。
- 外した 13 のファイルの、外す前の NoCoverage（769）を分母に残したままだと 72.0%（1991 / 2766）。さらに受け入れた 73 を生き残りに数えると 70.1%（1991 / 2839）。同じ数え方で前を数えると 49.7%（受け入れた 29 を生き残りに）。テストで上がったのは、この数え方で 49.7% → 70.1% の分。残りの 70.1% → 99.7% は、外したファイルと受け入れた壊し方の分。

ファイルごと（今、壊し方が1つ以上あるファイル。外したファイルは載せない）:

| ファイル                   | 壊し方 | 前の点 | 前の Survived / NoCoverage | 今の点 | 今の Survived / NoCoverage | 受け入れた |
| -------------------------- | ------ | ------ | -------------------------- | ------ | -------------------------- | ---------- |
| `client/atoms.ts`          | 684    | 97.7%  | 8 / 0                      | 100.0% | 0 / 0                      | 13         |
| `client/chip-layout.ts`    | 300    | 87.5%  | 27 / 1                     | 100.0% | 0 / 0                      | 9          |
| `client/coin-layout.ts`    | 157    | 55.4%  | 62 / 0                     | 100.0% | 0 / 0                      | 3          |
| `client/effects/frames.ts` | 44     | -      | （なかった）               | 100.0% | 0 / 0                      | 0          |
| `client/effects/hit.ts`    | 264    | 0.0%   | 0 / 235                    | 99.5%  | 0 / 1                      | 18         |
| `client/effects/runner.ts` | 65     | 58.7%  | 0 / 19                     | 100.0% | 0 / 0                      | 0          |
| `client/effects/winner.ts` | 162    | 0.0%   | 0 / 138                    | 99.3%  | 0 / 1                      | 4          |
| `client/pass.ts`           | 25     | 100.0% | 0 / 0                      | 100.0% | 0 / 0                      | 0          |
| `client/perf-stats.ts`     | 99     | -      | （なかった）               | 100.0% | 0 / 0                      | 0          |
| `client/room-link.ts`      | 109    | -      | （なかった）               | 100.0% | 0 / 0                      | 4          |
| `client/room-url.ts`       | 7      | 100.0% | 0 / 0                      | 100.0% | 0 / 0                      | 1          |
| `client/transition.ts`     | 51     | 71.4%  | 0 / 8                      | 100.0% | 0 / 0                      | 1          |
| `components/hoards.ts`     | 65     | 0.0%   | 24 / 0                     | 100.0% | 0 / 0                      | 6          |
| `components/team.ts`       | 14     | 100.0% | 0 / 0                      | 100.0% | 0 / 0                      | 0          |
| `server/common.server.ts`  | 74     | 100.0% | 0 / 0                      | 100.0% | 0 / 0                      | 2          |
| `server/demo-machine.ts`   | 29     | 93.8%  | 1 / 0                      | 100.0% | 0 / 0                      | 1          |
| `server/flood.ts`          | 10     | -      | （なかった）               | 100.0% | 0 / 0                      | 0          |
| `server/log.server.ts`     | 69     | 89.5%  | 0 / 4                      | 100.0% | 0 / 0                      | 0          |
| `server/room-core.ts`      | 424    | 98.4%  | 1 / 2                      | 98.4%  | 1 / 2                      | 6          |
| `server/room-ledger.ts`    | 63     | 100.0% | 0 / 0                      | 100.0% | 0 / 0                      | 0          |
| `server/room-machine.ts`   | 292    | 99.5%  | 1 / 0                      | 99.5%  | 1 / 0                      | 3          |
| `shared/dataset.ts`        | 102    | 98.1%  | 1 / 0                      | 100.0% | 0 / 0                      | 1          |
| `shared/demo.ts`           | 37     | 100.0% | 0 / 0                      | 100.0% | 0 / 0                      | 0          |
| `shared/payout.ts`         | 34     | 100.0% | 0 / 0                      | 100.0% | 0 / 0                      | 0          |
| `shared/protocol.ts`       | 48     | 100.0% | 0 / 0                      | 100.0% | 0 / 0                      | 0          |
| `shared/rules.ts`          | 16     | 88.9%  | 1 / 0                      | 100.0% | 0 / 0                      | 1          |

- 時間: 作り置きなしの全部の流しは 1647 秒（3194 の壊し方のうち、型で外した残りを流した）。そのあと、テストを直して流し直した2回は 409 秒と 4 秒（作り置きを使う）。最初の流し（dry run、24 のテストファイル）は約 40 秒。
- 流しているあいだに、メモリが足りずにカーネルがプロセスを1つ止めたことが1回あった（4コア、メモリ 15GB で `-j 3`）。結果は、その前と後の流しで同じだった。
- `vp test` は 26 のファイル、1825 のテスト（そのうち Node の 24 のファイル、1782 のテストを mutator が流す。残りの2つは workerd の `test/worker/`）。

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

### 受け入れた壊し方（`mutator.accepted.json`、74）

どんな入力でも見える違いが出ないもの（同じ動き）、乱数で決まる見た目のうち決めていないもの、道具が見誤るもの。1つずつの理由はファイルに書いた。

- **同じ動き（46）:** `room-core.ts` の機械の版の確かめ（4。`xstate/persist` の `restoreActor` も版の違う保存を error の局面にし、次の行で null になる）、`dirty` の合言葉と版番号の比べ（2）、`room-machine.ts` の盤面の作り置き（1。計算だけ増える。`oracle-gaps` は計算の量の法則で断る）、`atoms.ts` の 13（作り直した配列の中身が同じ、届かない枝、サーバーが守る決まりで出ない組み合わせ、知らせの番号の数え手）、`chip-layout.ts` の 5（最初の絵で割る数が 0、行き先を出すための試しのチップ、3列までの描く順）、`hit.ts` の 10（山の高さの配列の長さと、範囲の外への書き込み。`Float32Array` は範囲の外に書いても何も起きない。まだ時刻を決めていないコインの `Infinity` の確かめ、流れ込ませる時刻の決め直し）、`room-link.ts` の 4（届く前には起きない状態の確かめと、待つものがなくなるのは何かが届いたときだけ）、正規表現の `u` フラグ（3。ASCII だけの式と、トップの部屋番号の欄で数字でない文字を全部消す式。最後の1つは e2e を Vitest へ移したときに足した）、`common.server.ts` の 2、`room-url.ts`、`transition.ts` の 1 ずつ。
- **実数の乱数がちょうど境目の値になるときだけ違う（7）:** `hit.ts` の画面の端の `<` と `<=`（2）、床の `<` と `<=`（2）、早送りの窓の終わりの `>` と `>=`（1）、`winner.ts` の降り始めの時刻の比べ（2）。
- **決めていない見た目（18）:** 揺らぎの向き（左右を入れ替えた絵。`chip-layout.ts` 1、`coin-layout.ts` 2、`hit.ts` 2）、回る向きと揺れの向き（`hit.ts` 1、`winner.ts` 2）、散らすものを置く順と左右（`chip-layout.ts` 3）、チップの山の揺らぎの種の文字（`coin-layout.ts` 1）、`hoards.ts` の手で置いた傾きと高さ（6）。幅と数は法則で確かめていて、向きと置く順だけが決まっていない。
- **保存の形の版の文字と、道具の限界（3）:** `room-machine.ts` と `demo-machine.ts` の機械の版の文字（`version: "1"`）。同じビルドの中では保存と機械が同じ文字を持つので、文字そのものは見えない（違う版の保存を断ることは `room-core.test.ts` で確かめる）。前の版のこの項目には「手で壊すと `room-core.test.ts` の1つが落ちる」と書いていたが、いまは落ちない（寄せたときに、その確かめがなくなった）ので理由を直した。締め切りの `context: { deadline: null }` は、ルームの機械をデータセットの組ごとに1回だけ作る（`room-core.ts` の `machines`）ので、mutator は最初に機械を作ったテストしか通らないと見る。手で壊すと 57 のテストが落ちる。
- 受け入れたあとに、テストやオラクルが落とすようになった3つは外した（`hit.ts` の隣の列の番号の符号の2つは、端の列で足す列を変えるので同じ動きではなかった。`coin-layout.ts` の柱の枚数の揺らぎの割り算は、金貨の山のオラクルの「数と揺らぎの幅」が断る）。

### 残っている生き残り（Survived 2、NoCoverage 4）

| 場所                                      | 壊し方                                                     | 残す理由                                                                                                                                                                              |
| ----------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `room-machine.ts:66`（Survived）          | 最高配当の `odds >` → `>=`                                 | 同じ曲の中で、いちばん高いオッズの当たりに2チーム以上が賭けたとき、最高配当にどのチームを出すかは決まっていない（約束の問い。下の「見つけた約束の問い」の同じ増減の選び方と同じ種類） |
| `room-core.ts:310`（Survived）            | `message.type === "bet.place"` → `true`                    | 取り消し（`bet.undo`）の操作番号が、置いたチップの操作番号と同じだったときにどうするかは決まっていない（約束の問い。取り消しの送り直し）                                              |
| `room-core.ts:323`、`328`（NoCoverage）   | 「受け付けた賭けが台帳にない」「取り消した賭けがない」の文 | 受け付けたなら必ずあるので本番では通らない、型のための守りの例外の文                                                                                                                  |
| `hit.ts:81`、`winner.ts:37`（NoCoverage） | `openStage` に渡す絵の並び                                 | `hitScene`、`winnerScene` は `openStage`（WebGL）を呼んで中身に渡すだけの1行。中身（`coinShower`、`celebration`）は Node で確かめる。canvas は `e2e/effects.spec.ts`                  |

決まっていない2つ（`>` と `>=`、取り消しの操作番号）は、ルールを決めるまで生き残りとして残す（テストで決めない）。

#### 見つけたこと

- 当たりの演出で、噴き出す位置（カードの真ん中 ±20px）が画面の端から 8px より外になるとき（カードの真ん中が画面の端から 28px より内）、内向きに流れるコインは、端に押し戻されるたびに向きを外へ返され、落ちきるまで端に貼り付いて落ちる。直していない（振る舞いを変えないため）。テストは、噴き出す位置が 8px より内に収まるカードで確かめる。

### `oracle-gaps` と比べて

- **同じ種類の問いを指した:** 同じ値のときの選び方の `>` と `>=`（`room-machine.ts`。`oracle-gaps` は1曲の増減、mutator は最高配当）、どちらも決まっていない約束で、テストを足しても落とせない。金貨の山（`coin-layout.ts`）は、前はどちらでも決めていない数として残っていたが、冒頭の説明に数と幅を書いて、`oracle-gaps` は法則「数と揺らぎの幅」、mutator は `coin-layout.test.ts` の幅を使い切る確かめで落とすようにした（向きだけは決めていない見た目として受け入れた）。
- **mutator だけが見つけた:** オラクルの持ち主でないファイル（`atoms.ts`、`shared/`、`pass.ts`、`log.server.ts`、`common.server.ts`、`components/team.ts`）の抜け。端末の状態にはオラクルがないので、`oracle-gaps` では測れない。オラクルの持ち主の中では、`room-machine.ts:124` の「流した曲は歌手ごと」（テストのデータセットには、歌手をまたいで同じ ID の曲がなかった）と、`room-core.ts` の保存の版の確かめが `restoreActor` と重なっていること。
- **`oracle-gaps` だけが断っていた:** 前の mutator で `chip-layout.ts` に残っていた 27 の生き残り（と NoCoverage 1）の行を、`oracle-gaps` はほとんど計算の量の法則（bounded work。`chip-layout.ts` の 250 のうち 103 を最初に断った）で断っていて、出力の約束では断っていなかった。いまは、そのうち 19 を、出力で見える約束（揺らぎの幅を使い切る、奥の列の高さ、列のいちばん上の端、散らすものの大きさと離し方と傾き、など）を `chip-layout.test.ts` に書いて落とし、9 を理由を付けて受け入れた（同じ動き 5、決めていない見た目 4）。mutator には計算の量を見る仕組みがない。`*` → `/` のような壊し方は `oracle-gaps` にない。
- **`oracle-gaps` で終わらなかった2つ**（`chip-layout.ts:156` の両替の `return false` → `true`、`203` の `&&` → `||`）は、mutator では呼ばれた回数の上限で止め、落ちた（Killed）に数える。
- 壊し方の数が違う（`chip-layout.ts` で mutator 293、`oracle-gaps` 250）。mutator は型の合わない 71 を流さない。
- 2つは代わりにならない。オラクルの持ち主の6つのファイルの約束は `oracle-gaps` で、ほかのファイルと、変えたところの抜けは mutator で見る。

## 限界

- 生成する履歴の数は、ふだんの `vp test` で決めた数（ルーム 40、ルームの核 40、チップ 60、金貨 100）。重い試しは `ORACLE_RUNS_MULTIPLIER` で増やす。
- 端末の状態（`src/client/atoms.ts`）のオラクルはまだない（ふつうのテストは mutator で測った）。
- mutator は workerd の中と本物のブラウザの中のテストを流せないので、上の「壊さないファイル」の 13 は測っていない（`test/worker/`、e2e、VRT で確かめる）。判断の部分は Node で動くファイルへ分けて測っている。音（`sound.ts`）は e2e でも鳴ったかどうかを確かめていない。
- 演出（`hit.ts`、`winner.ts`）は、偽の舞台と偽の時計で、置き場所と動きの幅を数で確かめる。色の重なりや、本当に滑らかに見えるかは e2e と VRT の絵でしか見ていない。
- オラクルの ESLint の規則（`@tanstack/eslint-plugin-oracles`）は入れていない。このリポジトリの lint は oxlint で ESLint がなく、型検査も tsrs（TypeScript 7）なので、ESLint と @typescript-eslint を足すことになるため。
- 見た目の決めていない向きと置く順（`mutator.accepted.json` の「決めていない見た目」）と、データセットが入れ替わったときの扱い、同じ値のときの選び方、取り消しの送り直しは、決まるまで生き残りか受け入れとして残る。
