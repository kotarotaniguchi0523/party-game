# パーティーゲーム デザインドック（歌詞ワード・ベッティング）

> 元の文書: <https://claude.ai/artifact/GuT8xVuJ7B9Wdu7u6wZRrw>（2026-12-04 時点の内容をそのまま写したもの。食い違ったら元の文書を確かめる）

Dec 4, 2026 · @谷口昂太郎

この文書は「どう作るか」をまとめる。何を作るか（ルール、画面、ユーザーに見える状態遷移、例外、決まったこと）は [要件定義書](https://claude.ai/artifact/7yb1pZo9sqZwiREuM9UGRE) が正で、食い違ったら要件定義書に合わせてこちらを直す。版は 2026-12-04 時点の npm の最新版。「案」は試作で確かめるまでの仮置き。

## 1. 全体の形

画面とサーバー関数（TanStack Start）、WebSocket（Hono と hono-party）、ルームの Durable Object を1つの Worker にまとめ、データセットは R2 に置く。Hono は WebSocket を受けるためだけに使う（12/4 決定）。すべて Cloudflare の無料プランで動かす。

```mermaid
flowchart LR
  subgraph Phone["スマホ（各参加者）"]
    UI["React 19 + React Aria"]
    Store["Jotai store（ルームごと）"]
    Pixi["PixiJS（結果発表の演出）"]
    Sock["PartySocket"]
    UI --- Store
    Store --- Sock
    UI --- Pixi
  end
  CLI["手元の PC（データの検査と cf CLI）"]
  subgraph Worker["Cloudflare Worker（1つ）"]
    Entry["src/server.ts（入口、パスで振り分ける）"]
    Party["Hono と hono-party（/parties/*）"]
    Start["TanStack Start（共通のミドルウェア、画面、サーバー関数）"]
    subgraph DO["Room（Durable Object、ルームごと）"]
      Core["RoomCore（XState v6 の機械、賭けの台帳、時計）"]
      SQL[("SQLite（スナップショット）")]
      Alarm["アラーム（締め切り）"]
    end
    Entry -->|"/parties/*"| Party
    Entry -->|残りすべて| Start
    Party --> DO
    Start -->|ルームを作る、参加する| DO
  end
  R2[("R2（歌手ごとのデータセット）")]
  GHA["GitHub Actions（vp run build）"]
  Sock <-->|WebSocket| Entry
  UI -->|HTTP、サーバー関数| Entry
  CLI -->|cf r2 objects put| R2
  GHA -->|ビルド時に読む| R2
  GHA -->|公開| Worker
```

- **Worker は1つ:** 入口は自前の `src/server.ts` で、パスで振り分けるだけにする。`/parties/*`（WebSocket）は Hono と hono-party が受けてルームの Durable Object へつなぎ、残りはすべて TanStack Start に渡す。ルームを作る、参加するは TanStack Start のサーバー関数で受ける。ルームの Durable Object のクラスもここから書き出す。事前生成したページと JS・CSS は静的ファイルとして配るので、Worker のリクエスト数を使わない。Worker は R2 を読み書きしないので、R2 のバインディングは要らない。
- **Hibernation:** WebSocket は Hibernation API を使い、待っている間は稼働時間として数えない。
- **RoomCore を分ける:** 進行のルール（XState の機械、賭けの台帳、時計）は Durable Object に依存しない純粋なクラス `RoomCore` に置く。Durable Object は WebSocket と SQLite とアラームをつなぐ薄い橋にする。こうすると、ルールのテストが Node だけで速く回る（9章）。
- **端末は表示に専念:** 端末は届いた局面を Jotai に入れて画面を出す。点数計算と演出は端末の中で完結し、サーバーを通るのは参加、局面の切り替え、タップ1回ごとの賭けだけ。

### 呼び出しの分け方（12/4）

画面から普通に POST するものは TanStack Start のサーバー関数にし、WebSocket だけを Hono で受ける。

| 呼び出し | 受け口 | 理由 |
| --- | --- | --- |
| ルームを作る、参加する（画面からの POST） | TanStack Start のサーバー関数（`createRoom`、`joinRoom`） | 画面のコードから関数として呼べ、引数と戻り値に型が付く。URL と呼び出しの型を別に保たなくてよい |
| データセットを上げる、一覧を見る、消す | アプリには作らない。手元から `cf r2 objects put`、`list`、`delete` で R2 を直接操作する | 上げるのは自分1人で、手元の PC からだけ。アプリに口と認証を作らない（12/4 決定） |
| 再ビルドと公開 | GitHub Actions の Deploy を手で実行する | PR #1 の Deploy は手動実行ができる。アプリから起動する口は作らない |
| ルームの WebSocket | Hono と hono-party（`/parties/room/{code}`） | hono-party は Hono 用。Hono はこのためだけに置く（12/4 決定） |
| 賭け、司会者の操作 | WebSocket のメッセージ | 変えない |

- **POST を明示する:** サーバー関数の既定は GET で、GET は中身を URL の `?payload=` に載せる。作る、参加するは状態を変えるので `createServerFn({ method: 'POST' })` にする。違うメソッドで来ると 405 になる。
- **検査は Valibot のまま:** `.validator()` は Standard Schema を受けるので、Valibot の定義をそのまま渡す。
- **Durable Object へは `cloudflare:workers` から:** サーバー関数の中では `import { env } from 'cloudflare:workers'` でルームの Durable Object に届く。Hono の `c.env` を渡す仕組みは要らない。

```ts
// src/server/rooms.ts（案）
import { createServerFn } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { CreateRoomInput, JoinInput } from '../shared/schema' // Valibot

export const createRoom = createServerFn({ method: 'POST' })
  .validator(CreateRoomInput)
  .handler(async ({ data }) => {
    // 部屋番号を決め、env.ROOM の Durable Object にルームを作らせる
  })

export const joinRoom = createServerFn({ method: 'POST' })
  .validator(JoinInput)
  .handler(async ({ data }) => {
    // ルームに MEMBER.JOIN を送り、参加証を返す
  })
```

### 入口と WebSocket（12/4）

入口の `src/server.ts` はパスで振り分けるだけにする。`/parties/*` は Hono と hono-party に渡し、残りはすべて TanStack Start に渡す。Hono のミドルウェアは使わない。画面とサーバー関数に共通でかけるものは、TanStack Start の `src/start.ts` のミドルウェアに置く（下の「共通のミドルウェア」）。

```ts
// src/server.ts（案）
import handler from '@tanstack/react-start/server-entry'
import { Hono } from 'hono'
import { partyserverMiddleware } from 'hono-party'
export { Room } from './server/room' // ルームの Durable Object

type AppEnv = { Bindings: Env }

// Hono は WebSocket を受けるためだけに使う。ミドルウェアは hono-party だけ
const party = new Hono<AppEnv>().use(
  '/parties/*',
  partyserverMiddleware<AppEnv>({
    options: {
      // 自分のサイトの画面からの接続だけを通す
      onBeforeConnect: (req) =>
        req.headers.get('origin') === new URL(req.url).origin
          ? undefined
          : new Response('Forbidden', { status: 403 }),
      // WebSocket でないリクエストは、ルームを起こす前に断る
      onBeforeRequest: () => new Response('Not Found', { status: 404 }),
    },
  }),
)

export default {
  fetch(request, env, ctx) {
    if (new URL(request.url).pathname.startsWith('/parties/')) return party.fetch(request, env, ctx)
    // 画面とサーバー関数は TanStack Start へ。バインディングは cloudflare:workers の env から読む
    return handler.fetch(request)
  },
} satisfies ExportedHandler<Env>
```

- **TanStack Start 向けの公式の統合はない:** PartyServer の公式のパッケージで、フレームワーク向けは hono-party だけ。TanStack Start 向けのものは npm と PartyServer の資料に見当たらなかった（12/4）。hono-party の中身は partyserver の `routePartykitRequest` を呼ぶ薄いミドルウェア（2.1.0 のソース）。
- **パスは `/parties/room/{code}`:** `routePartykitRequest` は `/parties/<バインディング名を kebab-case にしたもの>/<ルーム名>` を受ける。バインディング `ROOM` なら `room` になる（partyserver 0.5.10 のソース）。
- **ルームへ HTTP では入れない:** ルームに `onRequest` を書かないと PartyServer は 404 を返すが、それでも Durable Object を起こしてリクエストを1つ使う。入口の `onBeforeRequest` で断れば使わない。ルームを作る、参加するは、サーバー関数から Durable Object を直接呼ぶので、この経路を通らない。
- **Start には request だけを渡す:** Cloudflare の手引きは `fetch: handler.fetch` をそのまま書くが、Start は2つめの引数をリクエストの設定（`context` など）として受け取る。Workers の env を渡さないよう、request だけを渡す。

### 共通のミドルウェア（12/4）

画面とサーバー関数に共通でかけるものは、`src/start.ts` の `requestMiddleware` に置く。リクエストのミドルウェアは画面の描画とサーバー関数の両方で動き、`handlerType` で画面（`router`）かサーバー関数（`serverFn`）かを見分けられる。

```ts
// src/start.ts（案）
import { createStart, createMiddleware, createCsrfMiddleware } from '@tanstack/react-start'
import { env } from 'cloudflare:workers'
import { makeLog, type Log } from './server/log'

const SERVER_FN_MAX_BYTES = 16 * 1024
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Strict-Transport-Security': 'max-age=15552000; includeSubDomains',
  'Referrer-Policy': 'strict-origin-when-cross-origin', // CSRF 対策の最後の手がかり（Referer）を残す
}

// リクエスト ID、1リクエスト1行のログ、見出し、サーバー関数の大きさと連打の制限
const common = createMiddleware().server(async ({ next, request, pathname, handlerType }) => {
  // ID は Cloudflare の Ray ID から作る。外から来た X-Request-Id は読まない
  const requestId = request.headers.get('cf-ray') ?? crypto.randomUUID()
  const log = makeLog(env, requestId)
  const route = { method: request.method, path: pathname } // クエリは書かない
  const started = Date.now()
  // 止めるときは Response を投げる。Start はそれをそのまま応答にする
  const reject = (status: number) => {
    log.warn('request rejected', { ...route, status })
    return new Response(null, { status })
  }

  if (handlerType === 'serverFn') {
    const size = Number(request.headers.get('content-length'))
    if (request.method === 'POST' && !(size > 0 && size <= SERVER_FN_MAX_BYTES)) throw reject(413)
    if (!(await allowed(request, log))) throw reject(429)
  }

  try {
    const result = await next({ context: { requestId, log } })
    const headers = result.response.headers
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value)
    headers.set('x-request-id', requestId)
    log.info('request', { ...route, status: result.response.status, ms: Date.now() - started })
    return result
  } catch (error) {
    if (error instanceof Response) log.warn('request rejected', { ...route, status: error.status })
    else log.error('request failed', error, route)
    throw error
  }
})

// PR #1 の連打対策。接続元の IP ごとに数え、バインディングの障害では止めずに通す
async function allowed(request: Request, log: Log) {
  try {
    const key = request.headers.get('cf-connecting-ip') ?? 'unknown'
    return (await env.API_RATE_LIMITER.limit({ key })).success
  } catch (error) {
    log.warn('rate limiter unavailable', { error: String(error) })
    return true
  }
}

const csrf = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === 'serverFn',
})

export const startInstance = createStart(() => ({
  requestMiddleware: [common, csrf],
}))
```

- **CSRF の対策は自分で入れる:** `src/start.ts` がないときは、TanStack Start がサーバー関数に CSRF の対策を自動で入れる。`src/start.ts` を置くとこれが外れ、開発中に警告が出るだけになる。あとでミドルウェアを足したときに静かに外れないよう、最初から自分で書いておく。
- **止めるときは Response を投げる:** 413 と 429 は `throw` した Response で返す。Start はミドルウェアから投げられた Response をそのまま応答にする（start-server-core 1.169.45 の `createStartHandler`）。
- **静的ファイルには届かない:** 事前生成した HTML と JS・CSS は Worker を通らずに配られるので、このミドルウェアはかからない。そちらの見出しは `public/_headers` で付ける。
- **WebSocket にも届かない:** `/parties/*` は入口で Hono に渡すので、Start のミドルウェアを通らない。接続の確かめは hono-party の `onBeforeConnect` でする。

### リクエスト ID とログ（12/4）

どのリクエストのログも、同じリクエスト ID で1本につながるようにする。

```ts
// src/server/log.ts（案）
import { createLogger } from '../lib/logger' // PR #1 のロガー（JSON のオブジェクトで出す）

// 共通のミドルウェア、サーバー関数、ルームで同じ項目のロガーを作る
export const makeLog = (env: Env, requestId: string) =>
  createLogger(env.LOG_LEVEL, { requestId, environment: env.ENVIRONMENT, version: env.CF_VERSION_METADATA?.id })

export type Log = ReturnType<typeof makeLog>
```

- **ID は Ray ID:** Cloudflare が付ける `cf-ray` から作り、外から来た `X-Request-Id` は読まない。端末が好きな値を名乗れないようにするため。端末に返る `CF-Ray` の見出しやダッシュボードの値と同じになる。手元の開発で `cf-ray` がなければ UUID。
- **画面とサーバー関数:** 共通のミドルウェアが1リクエスト1行を書く。サーバー関数の中で書くログは、ミドルウェアが context に入れた `log` を使う。
- **ルーム:** ルームの Durable Object は別の呼び出しになるので、サーバー関数から呼ぶときは引数で requestId を渡し、ルームのログにも付ける。WebSocket の接続はリクエストがそのままルームに届くので、`onConnect` で受け取ったリクエストの `cf-ray` から取る。メッセージにはリクエストがないので、部屋番号と版番号を付ける。
- **Workers のログとのつながり:** Workers Logs は `console.log` した JSON を項目ごとに分けて索引するので（公式の説明）、`requestId` や `status` で絞り込める。Cloudflare は呼び出しごとのログ（メソッド、URL、状態）も自動で残す。
- **書かないもの:** パスだけを書き、クエリは書かない。GET のサーバー関数は中身を `?payload=` に載せるため。参加証とニックネームも書かない。

### 残すもの、外すもの（12/4）

Hono を WebSocket だけにしたあと、PR #1 と前の案の仕組みをどこに置くかを決めた。TanStack Start（start-client-core 1.170.39、start-server-core 1.169.45）、hono-party 2.1.0、partyserver 0.5.10 のソースと、TanStack と Cloudflare の公式の資料で確かめた。

| 仕組み | 残すか | 置き場所 | 理由と注意 |
| --- | --- | --- | --- |
| リクエスト ID | 残す | `src/start.ts` の共通のミドルウェア | `cf-ray` から作る。応答に `x-request-id` を付ける |
| 1リクエスト1行のログ | 残す | 同上 | PR #1 の `createLogger` で、メソッド、パス、状態、かかった時間を書く。例外は中身を書いてから投げ直す |
| セキュリティの見出し | 残す | 同上。静的ファイルは `public/_headers` | Hono の secureHeaders の既定から、nosniff、X-Frame-Options SAMEORIGIN、HSTS を選ぶ。Referrer-Policy は CSRF 対策の手がかりを残すため `strict-origin-when-cross-origin`。CSP は初版は付けない |
| 中身の大きさの上限 | 残す | 同上。サーバー関数の POST だけ | Content-Length が 16KB を超えるか、ないときは 413。読む前に止める |
| 連打対策（`API_RATE_LIMITER`） | 残す | 同上。サーバー関数だけ | PR #1 の処理とバインディングを移す。接続元の IP ごとに数え、バインディングの障害では止めずに通す。ルームを作るたびに Durable Object を使うので、無料枠を守るために残す |
| CSRF の対策 | 残す | `createCsrfMiddleware`。サーバー関数だけ | 下の「CSRF の対策」 |
| Origin の確認 | 残す | hono-party の `onBeforeConnect` | CSRF の対策は WebSocket の接続を見ないため |
| WebSocket でない `/parties/*` を断る | 足す | hono-party の `onBeforeRequest` | ルームの Durable Object を起こさずに 404 にする |
| `/api/health`、`/api/client-errors` | 外す |  | 12/4 決定。端末のエラーを集める口はなくなる |
| Hono の requestId、secureHeaders、bodyLimit、`@hono/structured-logger`、`onError`、`notFound` | 外す |  | Hono を WebSocket だけにしたため。役目は上の行の TanStack Start のミドルウェアが持つ |
| Hono のほかのミドルウェア（csrf、cors、bearerAuth、standard-validator、hc など） | 使わない |  | Hono で受ける HTTP の口がない |

### CSRF の対策

サーバー関数は TanStack Start の `createCsrfMiddleware` で守る。

- **見るリクエスト:** `filter` に合うものすべて。メソッドも中身の形（フォーム、JSON、GET）も問わないので、どの形で来ても自分のサイトの画面からの呼び出しだけを通せる。
- **判定:** Sec-Fetch-Site があればそれだけで決める。なければ Origin、それもなければ Referer を見る。3つともなければ断る。
- **WebSocket は Origin で守る:** CSRF の対策は WebSocket の接続を見ない（Start に届かない）。参加証はメッセージで送り Cookie を使わないので、よそのサイトからつながれても参加証がなければ何もできない。Origin の確認は念のための二重の守り。

## 2. 使う技術

| 層 | 技術 | 役割 |
| --- | --- | --- |
| 画面 | React 19、Vite 8、TanStack Start 1.170（経路は中の TanStack Router が `src/routes` から作る）、TypeScript | データで決まるページ（曲の一覧など）はビルド時に事前生成する。ゲームの画面は端末だけで描く（`ssr: false`） |
| 画面の部品 | React Aria Components | ボタン、ダイアログ、通知の振る舞いと読み上げ。ワードのカードとチップも React Aria のボタンにする。見た目は自前の CSS |
| 端末の状態 | Jotai 3.1 と jotai-family 1.1、PartySocket | サーバーから届いた局面を入れ、そこから画面に要る値を作る（3章） |
| 進行のルール | XState 6.0.0-beta.8、サーバーのルームの中だけ | 6章の状態遷移図をそのままコードにする |
| メッセージの確認 | Valibot | API と WebSocket のメッセージの形を、端末とサーバーで同じ定義で確かめる |
| 演出 | PixiJS 8、@pixi/sound、CSS と Web Animations API | 大量のコイン、音、チップが飛んで積もる小さな動き |
| 端末への保存 | ブラウザ標準の HTTP キャッシュ、localStorage | 画面と音のファイル、参加証。PWA は作らない |
| API | TanStack Start のサーバー関数（画面からの POST）、Hono 4.13（WebSocket の受け口だけ） | データセットは API を通さず、手元から cf CLI で R2 に直接上げる。ルームを作る、参加するは画面から関数として呼ぶ |
| 同期 | Durable Objects（SQLite）、WebSocket Hibernation API、PartyServer、hono-party、PartySocket | ルームごとの局面、賭け、点数 |
| データ | R2 | 歌手ごとのデータセットのJSON |
| ビルドと公開 | GitHub Actions、Vite+（`vp`）、`@cloudflare/vite-plugin`、TanStack Start の事前生成 | 画面と Worker を1回のビルドで作り、1つの Worker として出す |
| 開発環境 | Node 24、pnpm 12.26、Vite+ 1.9 | コマンドは `vp` にまとめる（9章） |

### TanStack Start での組み立て

- **ビルド時のデータ:** ビルドの最初に R2 から全歌手のデータセットを取ってきて `src/data/` に書き、Valibot で検査する（だめならビルドを止める）。ルームの Durable Object も同じファイルを読み込むので、画面と判定のデータの版がそろう。
- **事前生成:** `tanstackStart({ prerender: { enabled: true } })` で、データで決まるページを HTML にする。経路に変数があるページ（`/room/$code` など）は対象にならない。
- **ゲームの画面:** ルームとゲームの経路は `ssr: false`。PixiJS と WebSocket は端末でしか動かないため。
- **Cloudflare への載せ方:** 設定は Vite+ の `defineConfig`（`vite-plus` から読む）に、`@cloudflare/vite-plugin`（`viteEnvironment: { name: 'ssr' }`）と `tanstackStart()` を並べる。
- **Hono は WebSocket だけ:** WebSocket をつなぐ hono-party が Hono 用なので、そのためだけに Hono を置く（12/4 決定）。PR #1 の `/api/health` と `/api/client-errors` は外し、ログ、見出し、連打対策は TanStack Start のミドルウェアに移す（1章）。画面からの呼び出しはサーバー関数にそろえる。
- **キャッシュ:** ハッシュ付きの JS・CSS・音は `public/_headers` で `Cache-Control: public, max-age=31536000, immutable` にし、HTML は既定のままにする。
- **AI での書きやすさ:** TanStack Start は版ごとに API の名前が変わってきたので、パッケージに同梱の Skill を正とする（10章）。

### 使うライブラリと大きさ

大きさは圧縮して gzip にかけた実測（2026-12-04）。端末が読む JavaScript は合計でおよそ 334KB、PixiJS を結果発表の前に遅れて読めば、最初に読むのは約 164KB。

| 用途 | ライブラリ（版） | 端末での大きさ | 選んだ理由 | 気をつけること |
| --- | --- | --- | --- | --- |
| 画面 | React 19.3、react-dom | 69KB | ユーザーの決定。周りの部品がいちばんそろっている | なし |
| 画面のフレームワーク | `@tanstack/react-start` 1.170 | 約43KB | ビルド時のデータでページを事前生成でき、Workers に公式の手順で載る。経路に型が付く | ゲームの経路は `ssr: false` |
| 画面の部品 | `react-aria-components` 1.23 | 32KB 以下 | 振る舞いと読み上げが入っている。公式の MCP、Skill、llms.txt がある | 通知（Toast）はまだ `UNSTABLE_` の名前 |
| 端末の状態 | `jotai` 3.1、`jotai-family` 1.1 | 約4KB（core、`selectAtom`、`atomFamily` で実測 3.8KB） | 3章のとおり、届いた局面から画面ごとの値を作る式が多い | v3 で `atomFamily` は `jotai/utils` から `jotai-family` に移った |
| 進行のルール | XState 6.0.0-beta.8（サーバーだけ） | 0KB | 遷移を関数で書け、制限時間を状態の timeout で書ける | ベータ。7章の方針で書く |
| 同期 | PartyServer 0.5、hono-party 2.1、PartySocket 1.3 | 4KB | ルーム単位の WebSocket と休止。切れたら自動でつなぎ直す | `maxEnqueuedMessages: 0` で、切れている間の送信をためない |
| API の呼び出し | TanStack Start のサーバー関数（`createServerFn`） | 0KB（Start に含まれる） | 画面のコードから関数として呼べ、引数と戻り値に型が付く | 既定は GET なので POST を明示する |
| メッセージの確認 | Valibot 1.6 | 約1KB〜 | 使う関数だけが入る。Standard Schema で TanStack Start のサーバー関数と XState の両方に渡せる | エラーの文言は自前で日本語にする |
| コインの大量演出 | PixiJS 8.23 | 169KB | WebGL で大量のコインを描ける。1枚の canvas を命令で動かす | `@pixi/react` は使わない。遅れて読み込む |
| 音 | @pixi/sound 6.0 | 8KB | 効果音を1つのファイルにまとめて鳴らせる | 最初のタップで音を解除しておく |
| 動きの手触り | CSS と Web Animations API | 0KB | チップが飛んで積もる動きは数が少なく、ブラウザで足りる | 物足りなければ Motion の軽い版を足す |
| サーバー | Hono 4.13（WebSocket の受け口だけ） | 0KB | hono-party が Hono 用。共通の仕組みは TanStack Start のミドルウェアに置く（1章） | Hono のミドルウェアは使わない（1章） |

## 3. 端末の状態管理（Jotai を入れる、12/4）

Jotai を入れる。jotai-eager は入れない。

**入れる理由:** 端末が持つ値は「サーバーの局面」だけではなくなった。他チームの賭けをずっと見せ、タップしたチップをサーバーの返事より先に飛ばし、時計のずれを直し、司会者モードをオンオフする。これらから「このカードに積むチップ」「いま使える残高」「順位」「出す画面」を作る式が多く、1つの入れ物（`useSyncExternalStore`）で書くと、カード1枚が変わるたびに全部を描き直すか、自前で絞り込みを書くことになる。Jotai なら、値ごとの atom と、そこから作る atom を並べるだけで、変わったところだけが描き直される。増えるのは約4KB。

**jotai-eager を入れない理由:** jotai-eager は非同期の atom を同期のように扱うための道具。この作りでは、サーバーから届いたものはすべて同期の値として store に入れるので、非同期の atom がない。

| atom | 種類 | 中身 |
| --- | --- | --- |
| `snapshotAtom` | 元の値 | サーバーが送った局面（局面、版番号、チーム、残高、全チームの賭け、締切時刻） |
| `clockOffsetAtom` | 元の値 | サーバーの時計とのずれ（`serverNow` から測る） |
| `connectionAtom` | 元の値 | つながりの状態（6.3） |
| `selectedChipAtom` | 元の値 | 選んでいるチップの額 |
| `pendingOpsAtom` | 元の値 | 送ったがまだ返事が来ていない操作（楽観表示） |
| `myPlacedAtom` | 元の値 | この端末が置いたチップの順番（取り消しに使う） |
| `hostModeAtom` | 元の値 | 司会者モードのオンオフ（この端末だけ、6.5） |
| `confirmAtom` | 元の値 | 開いている確認ダイアログ |
| `cardStackAtom(wordId)` | 作る値（`atomFamily`） | そのカードに積むチップ。確定分と自分の送信中の分を合わせる |
| `spendableAtom` | 作る値 | 自チームの残高から、送信中の分を引いた額 |
| `rankingAtom` | 作る値 | 全チームの順位 |
| `screenAtom` | 作る値 | 出す画面（6.6 の表） |

- **正はサーバー:** 端末は賭けの成否を決めない。`pendingOpsAtom` は見せ方のためだけにあり、`bet.applied` か `bet.rejected` が来たら消す。
- **形を保ったまま入れる:** 届いたメッセージを入れるとき、変わっていないチームやカードは前と同じオブジェクトを使う。これで `cardStackAtom` が変わったカードだけを描き直す。
- **store はルームごと:** ルームに入るたびに `createStore()` で作り、WebSocket の受け取りで `store.set` する。ルームを出たら捨てる。

## 4. 賭けの同期

全員が自分のスマホで同じ盤面を開き、タップでチップを置く。自分のチームの分も、ほかのチームの分も、置かれたらすぐ全員の画面に積み上がる（要件定義書の F6、F21）。

1. **賭けの正はサーバーに1つ:** 全チームの賭けはルームの Durable Object（`RoomCore` の賭けの台帳）だけが持ち、WebSocket で全員に配る。締め切りの時点でここにある賭けを、各チームの賭けとして確定する。
2. **送るのは「どのワードにいくら」だけ:** タップ1回で `bet.op` を1通送る。中身は操作番号（端末ID と連番）、ワードのID、チップの額（または取り消し）。指の動きは送らないので、弱い Wi-Fi でも詰まらない。
3. **1通ずつ処理する:** Durable Object は届いたメッセージを1通ずつ処理するので、同じチームの2人が同時にタップしても順番が決まる。残高を超えたら、後から届いた方を却下する。チップを奪い合わないので、操作権は要らない。
4. **結果の配り方:** 受け付けたら `bet.applied` を全員へ、却下したら `bet.rejected` を送った端末だけへ返す。同じ操作番号が2回届いたら、2回目は何もせず前の結果を返す（つなぎ直しの送り直し対策）。
5. **楽観表示:** タップしたチップは返事を待たずにカードへ飛ばして見せ、`pendingOpsAtom` に入れる。却下されたら手元へ戻し、理由を画面の上に短く出す。切れている間はチップを置けない。
6. **取り消し:** その端末が最後に置いたチップを1枚ずつ外す（要件定義書の F22、案）。サーバーは操作番号でその端末の分だけを外す。締め切り後は押せない。
7. **締め切り:** BETスタートを受けた時刻に制限時間を足した時刻が締切時刻。サーバーは締切時刻から3秒の猶予まで受け付ける。猶予は画面に出さず、端末の残り時間は締切時刻で0になる。受け付けるかどうかは、サーバーに届いた時刻だけで決める。
8. **時計のずれ:** サーバーは `round.timer` と `room.snapshot` に `serverNow` を入れる。端末はずれを `clockOffsetAtom` に持ち、残り時間をそれで直す。
9. **つなぎ直し:** 切れて戻ったら `room.snapshot` を受け取り、送信中だった操作のうち、スナップショットに入っているものは確定、入っていないものは手元へ戻す。

**通信量:** 5チーム×4人が20秒で1人10回タップしても、1曲でサーバーが受け取るメッセージは約200通。無料枠では受信20通を1リクエストと数えるので約10リクエストで、1日10万の枠に十分収まる。

## 5. シーケンス図

登場するのは、スマホ（React と Jotai）、PartySocket、Worker（hono-party と TanStack Start のサーバー関数）、ルームの Durable Object（中の RoomCore）、R2。Worker が Durable Object へ渡すところは省き、必要なときだけ書く。

### 5.1 ルームを作って参加する

```mermaid
sequenceDiagram
  autonumber
  actor A as 最初の人のスマホ
  actor B as 参加する人のスマホ
  participant W as Worker（TanStack Start のサーバー関数）
  participant R as Room DO（RoomCore）
  A->>W: createRoom（POST。初期コイン、曲数、制限時間）
  Note over W: Start の共通のミドルウェアと CSRF 対策、Valibot の検査
  W->>R: 部屋番号でルームを作る（lobby）
  W-->>A: 4桁の部屋番号
  B->>W: joinRoom（POST。部屋番号、ニックネーム、チーム）
  W->>R: MEMBER.JOIN
  alt 待ち受け中か、開始前のデモ中
    R-->>W: 参加証、同じ名前があれば番号を付けた名前
    W-->>B: 参加証（localStorage に保存）
    B->>R: WebSocket /parties/room/{code}（Origin を確かめてからつなぐ。参加証）
    R-->>B: room.snapshot（局面、版番号、serverNow）
    R-->>A: member.update（全員へ）
  else ゲームが始まっている
    R-->>W: 参加不可
    W-->>B: 「途中からは参加できません」
  end
```

### 5.2 司会者モードで進める（曲名の表示と BETスタート）

```mermaid
sequenceDiagram
  autonumber
  actor H as 司会者モードの端末
  actor P as ほかの端末
  participant R as Room DO（RoomCore）
  H->>R: admin.showTitle（expectedVersion = 12）
  alt 版番号が合う
    R->>R: titleShown へ、版番号 13
    R-->>H: round.start（歌手、曲、版番号 13）
    R-->>P: round.start（同じもの）
  else 版番号が古い（ほかの司会者が先に押した）
    R-->>H: admin.rejected（いまの版番号）
  end
  H->>R: admin.betStart（expectedVersion = 13）
  R->>R: betting へ。締切時刻 = 受けた時刻 + 制限時間
  R->>R: SQLite に保存、アラームを締切時刻 + 3秒に
  R-->>H: round.timer（締切時刻、serverNow）
  R-->>P: round.timer（締切時刻、serverNow）
```

### 5.3 タップで賭ける

```mermaid
sequenceDiagram
  autonumber
  actor T as タップした端末
  participant J as Jotai store
  participant R as Room DO（RoomCore）
  actor O as ほかの端末
  T->>J: pendingOps に追加、チップを飛ばす
  T->>R: bet.op（opId、wordId、amount）
  R->>R: 局面、締切時刻 + 3秒、残高、opId の重複を確かめる
  alt 受け付けた
    R-->>T: bet.applied（opId、新しい残高と賭け）
    R-->>O: bet.applied（同じもの）
    T->>J: pending を確定へ
    O->>O: 他チームのカードにも積み上がる
  else 却下（残高不足、締め切り後、局面違い）
    R-->>T: bet.rejected（opId、理由）
    T->>J: pending を外し、チップを手元へ戻す
  end
```

### 5.4 取り消し

```mermaid
sequenceDiagram
  autonumber
  actor T as 取り消した端末
  participant R as Room DO（RoomCore）
  actor O as ほかの端末
  T->>T: myPlaced の最後のチップを「取り消し中」に
  T->>R: bet.op（opId、undo、外す opId）
  alt 締め切り前で、その端末のチップ
    R-->>T: bet.applied（外した、残高を戻した）
    R-->>O: bet.applied（同じもの）
  else 締め切り後か、もう外れている
    R-->>T: bet.rejected（理由）
    T->>T: チップを元に戻す
  end
```

### 5.5 締め切り

```mermaid
sequenceDiagram
  autonumber
  participant R as Room DO（RoomCore）
  participant A as DO のアラーム
  actor E as 全端末
  E->>E: 残り時間は締切時刻で0（チップを置けなくなる）
  alt DO が起きている
    R->>R: betting の timeout（制限時間 + 3秒）で locked へ
  else DO が休止している
    A->>R: 締切時刻 + 3秒に起こす
    R->>R: SQLite から restoreActor で戻し、DEADLINE を送る
  end
  R->>R: 賭けを確定して SQLite に保存
  R-->>E: round.lock（確定した全チームの賭け）
```

### 5.6 答えの開示

```mermaid
sequenceDiagram
  autonumber
  actor H as 司会者モードの端末
  participant R as Room DO（RoomCore）
  actor E as 全端末
  H->>H: 確認ダイアログ「答えを開示しますか」
  H->>R: admin.reveal（expectedVersion）
  R->>R: 1つ前のスナップショットを取り消し用に残す
  R->>R: 正解ワードと払い戻しを計算し、残高に足す
  R-->>E: round.reveal（正解ワード、チームごとの払い戻し、合計）
  E->>E: PixiJS を読み込み、コインの演出、順位を更新
```

### 5.7 つなぎ直す

```mermaid
sequenceDiagram
  autonumber
  actor T as 端末
  participant S as PartySocket
  participant R as Room DO（RoomCore）
  S-->>T: close（connection を reconnecting に、チップを押せなくする）
  S->>R: 自動でつなぎ直す（参加証）
  R-->>T: room.snapshot（いまの局面、版番号、serverNow）
  T->>T: pendingOps をスナップショットと突き合わせる
  T->>T: 入っている操作は確定、入っていない操作はチップを手元へ
  T->>T: connection を live に
```

### 5.8 司会者2人が同じ操作を押す

```mermaid
sequenceDiagram
  autonumber
  actor H1 as 司会者モード 1
  actor H2 as 司会者モード 2
  participant R as Room DO（RoomCore）
  H1->>R: admin.nextSong（expectedVersion = 20）
  H2->>R: admin.nextSong（expectedVersion = 20）
  R->>R: 先に届いた方で次の曲へ、版番号 21
  R-->>H1: round.start（版番号 21）
  R-->>H2: round.start（版番号 21）
  R-->>H2: admin.rejected（版番号が古い）
  H2->>H2: 何もしない（画面はすでに次の曲）
```

### 5.9 データセットを上げてビルドする

```mermaid
sequenceDiagram
  autonumber
  actor M as データを用意する人
  participant L as 手元の PC
  participant B as R2
  participant G as GitHub Actions
  participant W as Worker
  M->>L: vp run check-data（案）
  L->>L: Valibot で形を、続けて ID の参照とオッズを検査
  M->>B: cf r2 objects put（datasets/{artistId}.json）
  M->>G: Deploy を手で実行
  G->>B: cf r2 objects list と get で全歌手のデータセットを取る
  G->>G: 同じ検査をして src/data/ に書き、vp run build（事前生成）
  G->>W: 公開（ゲームの最中には出さない）
```

## 6. 実装の状態遷移図

要件定義書の状態遷移図は「ユーザーに見える動き」を描く。ここでは、それをコードにするときの形を描く。サーバーの機械（6.1、6.2）と、端末の Jotai の atom が持つ状態（6.3 から 6.5）と、局面から画面を決める表（6.6）。

### 6.1 ルームの機械（RoomCore の中の XState v6）

```mermaid
stateDiagram-v2
  [*] --> lobby
  lobby --> waiting: ADMIN.START_GAME（1チーム以上）
  waiting --> titleShown: ADMIN.SHOW_TITLE
  waiting --> waiting: ADMIN.CHANGE_ARTIST
  waiting --> finished: ADMIN.END
  titleShown --> waiting: ADMIN.UNDO
  titleShown --> betting: ADMIN.BET_START
  betting --> locked: DEADLINE（timeout か アラーム）
  betting --> titleShown: ADMIN.ABORT（賭けを戻す）
  locked --> revealed: ADMIN.REVEAL
  locked --> titleShown: ADMIN.ABORT（賭けを戻す）
  revealed --> locked: ADMIN.UNDO（払い戻しを戻す）
  revealed --> titleShown: ADMIN.NEXT_SONG（曲数に達していない）
  revealed --> waiting: ADMIN.CHANGE_ARTIST
  revealed --> finished: ADMIN.FINAL（曲数を終えた）
  revealed --> finished: ADMIN.END
  finished --> waiting: ADMIN.UNDO
  finished --> lobby: ADMIN.PLAY_AGAIN
  finished --> closed: ADMIN.CLOSE
  closed --> [*]
```

- **状態が変わらないイベント:** `MEMBER.JOIN` と `SETTINGS.UPDATE`（lobby だけ受け付け、ほかは却下）、`BET.PLACE` と `BET.UNDO`（betting だけ）は、同じ状態のまま context を変える遷移として書く。
- **版番号:** 遷移が起きるたびに context の `version` を1つ上げる。`ADMIN.*` は `expectedVersion` を持ち、いまの `version` と違えば遷移せず `admin.rejected` を返す。
- **締め切り:** betting に `after`（制限時間 + 3秒）を付けて locked へ移す。休止に備え、Durable Object のアラームでも締切時刻 + 3秒に起こし、`DEADLINE` を送る。どちらが先でも、2回目は locked では無視される。
- **取り消し:** `ADMIN.UNDO` の行き先は、いまの状態ごとに1つに決まっている（titleShown なら waiting、revealed なら locked、finished なら waiting）。払い戻しを戻すため、revealed に入るときに1つ前のスナップショットを context に残す。
- **デモの入口:** lobby、waiting、revealed で `ADMIN.DEMO_START` を受けると、ルームの機械は止めたまま、デモの機械（6.2）を起こす。ルームの機械の状態も取り消しの履歴も変えない。

### 6.2 デモの機械

```mermaid
stateDiagram-v2
  [*] --> practicing: ADMIN.DEMO_START
  practicing --> practicing: BET.PLACE / BET.UNDO（練習用のコイン）
  practicing --> practiceRevealed: ADMIN.DEMO_REVEAL
  practiceRevealed --> practicing: ADMIN.DEMO_RETRY（コインを配り直す）
  practicing --> [*]: ADMIN.DEMO_END
  practiceRevealed --> [*]: ADMIN.DEMO_END
```

- デモの機械は別の actor にし、練習用のコインと賭けは自分の context にだけ持つ。終わったら捨てる。ルームの機械の `version` は上げない。
- デモ中のルームの機械は、`ADMIN.*` のうち `DEMO_*` 以外を却下する（要件定義書の例外41、47）。ロビーからのデモ中だけ `MEMBER.JOIN` を受け付ける。

### 6.3 つながり（`connectionAtom`）

```mermaid
stateDiagram-v2
  [*] --> noPass
  noPass --> joining: 参加する（joinRoom）
  joining --> connecting: 参加証を受け取った
  joining --> refused: 参加不可（ゲームが始まっている）
  [*] --> connecting: 参加証が localStorage にある
  connecting --> syncing: open
  syncing --> live: room.snapshot を受け取った
  live --> reconnecting: close
  syncing --> reconnecting: close
  reconnecting --> syncing: open（PartySocket が自動で）
  connecting --> refused: 参加証が無効
  refused --> [*]
```

- チップを押せるのは live のときだけ。reconnecting では画面の上に「つなぎ直しています」と出す。
- syncing で受け取ったスナップショットと `pendingOpsAtom` を突き合わせる（4章の9）。

### 6.4 チップ1枚の一生

```mermaid
stateDiagram-v2
  [*] --> flying: タップ（pendingOps に入る）
  flying --> placed: bet.applied
  flying --> returned: bet.rejected
  flying --> unknown: 返事の前に切れた
  unknown --> placed: スナップショットに入っていた
  unknown --> returned: スナップショットに入っていない
  placed --> undoing: 取り消し（この端末の最後の1枚）
  undoing --> removed: bet.applied
  undoing --> placed: bet.rejected
  placed --> settled: round.lock
  returned --> [*]
  removed --> [*]
  settled --> [*]
```

### 6.5 司会者モード（`hostModeAtom`、この端末だけ）

```mermaid
stateDiagram-v2
  [*] --> off
  off --> on: メニューでオン
  on --> off: メニューでオフ
  state on {
    [*] --> ready
    ready --> confirming: 大事な操作（開示、最終結果へ、終了）
    confirming --> ready: やめる
    confirming --> sending: はい
    ready --> sending: ほかの操作
    sending --> ready: 局面が進んだ、または admin.rejected
  }
```

- オンオフは端末の中だけで、サーバーには伝えない。サーバーは `admin.*` を誰からでも受け付け、版番号で二重を防ぐ。
- sending のあいだは同じボタンを押せなくする。`admin.rejected` なら「ほかの人が先に進めました」と短く出す。
- オフにしても賭けやチップの状態には触れない。

### 6.6 局面から画面を決める（`screenAtom`）

| ルームの局面 | つながり | 出す画面 | 重ねるもの |
| --- | --- | --- | --- |
| （参加証なし） | noPass、joining | S1 トップ、ルームを作る人は S2 設定 | なし |
| （参加不可） | refused | S1 に「ゲームが始まっているので参加できません」 | なし |
| lobby | live | S3 ロビー | 司会者モードなら S5（設定、デモ、ゲームを開始） |
| waiting | live | S4 盤面（曲を待つ表示） | S5（歌手を変える、曲名を表示、デモ、終了） |
| titleShown | live | S4 盤面（曲名、チップは押せない） | S5（BETスタート、取り消し） |
| betting | live | S4 盤面（残り時間、チップを押せる） | S5（中断） |
| locked | live | S4 盤面（BET受付終了） | S5（答えを開示、中断） |
| revealed | live | S6 ラウンド結果 | S5（次の曲へ、最終結果へ、取り消し、歌手を変える、デモ） |
| finished、closed | live | S7 最終結果 | S5（取り消し、もう一度遊ぶ、閉じる） |
| デモ中 | live | S4 盤面に「練習」 | S5（デモの開示、やり直す、デモ終了） |
| どれでも | reconnecting | 直前の画面のまま | 上に「つなぎ直しています」、チップは押せない |

## 7. XState v6 で書くときの方針

- **RoomCore に閉じ込める:** 機械、賭けの台帳、時計を `RoomCore` に入れ、Durable Object はメッセージを受けて `core.send()` し、出てきたメッセージを配り、スナップショットを SQLite に書くだけにする。時計は注入できるようにし、テストでは偽の時計を渡す。
- **遷移は関数で書く:** `{ target, context }` を返す関数で書く。v6 では `assign` や文字列の遷移先がないので、v5 の例はそのまま使えない。全員への配信は `enq`（`emit` など）で出す。
- **行き先は書いたとおりに:** 分かれる遷移は `if` で分け、分かれた先ごとに違う状態へ移す。テストで、どの分かれ道を通ったかが状態で見分けられるようにするため（9章）。
- **形は1か所:** 操作とイベントの形は Valibot で1か所に定義し、XState の `setup` の schemas、サーバー関数とデータセットの検査、端末から送る前の確認の3か所で同じものを使う。
- **休止から戻る:** SQLite に保存したスナップショットから `restoreActor` で戻す。締切時刻も保存し、アラームで起こす。
- **デモは別の機械:** 本番の状態と取り消しの履歴に触れない。
- **取り消しは1段階:** 1つ前のスナップショットだけを持って戻す。
- **版を固定する:** 6.0.0-beta.8 に固定し（^ を付けない）、使う API を少なく保つ。試験段階の `xstate/durable` は使わない。

## 8. API、WebSocket、データ

### API（案）

データセットを上げる、消す、再ビルドを始めるための API は作らない（12/4 決定）。データセットは手元から cf CLI で R2 に直接上げ、再ビルドは GitHub Actions を手で実行する（下の「上げ方」）。

このためアプリに認証のコードは要らない。R2 に書けるのは、cf CLI で Cloudflare にログインした人と、CI に置いた API トークンだけになる。

| メソッドとパス | 用途 |
| --- | --- |
| `createRoom`（サーバー関数、POST） | ルームを作る。設定（初期コイン、曲数、制限時間）を受け取り、4桁の部屋番号を返す |
| `joinRoom`（サーバー関数、POST） | ニックネームとチームを登録して参加する。参加証を返す |
| `GET /parties/room/{code}` | ルームの WebSocket。hono-party がルームの Durable Object へつなぐ。Origin が自分のサイトでなければ 403 |

サーバー関数の URL は TanStack Start が決めるので、表の2行はパスではなく関数の名前で書く。決まった URL を持つのは WebSocket だけ。PR #1 の `/api/health` と `/api/client-errors` は外す（12/4 決定）。

### WebSocket のメッセージ（案）

| 種類 | 向き | 中身 |
| --- | --- | --- |
| `room.snapshot` | サーバー → 端末 | 局面、版番号、`serverNow`、チームとメンバー、残高、全チームの賭け、締切時刻。接続直後とつなぎ直したとき |
| `member.update` | サーバー → 全員 | 参加、チームやニックネームの変更 |
| `admin.*` | 司会者モードの端末 → サーバー | 歌手を変える、曲名を表示、BETスタート、答えを開示、中断、取り消し、次の曲へ、最終結果へ、終了、デモなど。`expectedVersion` を付ける |
| `admin.rejected` | サーバー → 送った端末 | 版番号が古かった。いまの版番号 |
| `round.start` | サーバー → 全員 | 曲名の表示。歌手と曲のID、版番号 |
| `round.timer` | サーバー → 全員 | BETスタート。締切時刻と `serverNow` |
| `bet.op` | 端末 → サーバー | 操作番号（端末ID と連番）、ワードのID、チップの額、または取り消しと外す操作番号 |
| `bet.applied` | サーバー → 全員 | 受け付けた操作、新しい残高と賭け |
| `bet.rejected` | サーバー → 送った端末 | 却下した操作番号と理由 |
| `round.lock` | サーバー → 全員 | 締め切り。確定した全チームの賭け |
| `round.reveal` | サーバー → 全員 | 正解ワードのID、チームごとの払い戻しと合計 |

### データセットのJSON（案）

歌手1人分を1つのJSONにまとめる。歌詞の文章は持たず、ワードと曲ごとの正解ワードのIDだけを持つ。例のワードや曲名は形を示すための仮のもの。

```json
{
  "schemaVersion": 1,
  "artist": { "id": "artist-a", "name": "歌手A" },
  "words": [
    { "id": "w01", "text": "夏", "odds": 2.2 },
    { "id": "w02", "text": "涙", "odds": 4.2 },
    { "id": "w03", "text": "自転車", "odds": 14 }
  ],
  "songs": [
    { "id": "s001", "title": "曲タイトル1", "answers": ["w01", "w03"], "board": ["w01", "w02", "w03"] }
  ]
}
```

| 項目 | 意味 | 必須 |
| --- | --- | --- |
| `artist` | 歌手のIDと表示名 | 必須 |
| `words[].odds` | そのワードのオッズ（倍率）。1より大きい数で、小数1桁まで。曲やワードと一緒にこの JSON に入れて上げ、アプリでは計算しない（12/4 決定） | 必須 |
| `songs[].answers` | その曲のサビに入っている正解ワードのID | 必須 |
| `songs[].board` | その曲の盤面に並べるワードのID。なければ歌手のワード表全体を使う | 任意 |

- 上げる前に手元で検査する: IDの重複、`answers` と `board` が `words` にないIDを指していないか、`odds` が1より大きい数か。定義は `src/shared/` の Valibot の1つだけを使い、`vp run check-data <ファイル>`（案）で確かめてから上げる。ビルドでも同じ検査をし、だめならビルドを止めて公開しない。

### 保存先は R2（12/4 決定）

「JSONを上げて、ビルドでそのまま使う」流れには R2 の方が素直なので R2 にし、D1 は使わない。D1 が合うのは曲やワードを1件ずつ検索・修正したいときで、今回はまとめて差し替えるだけ。ゲーム中の点数や賭けはルームの Durable Object の SQLite が持つ。

### 上げ方（cf CLI、12/4 決定）

管理API は作らず、手元から cf CLI で R2 を直接操作する。コマンドの形は `cf` 1.0.0-rc.7 に同梱のコマンド一覧で確かめた。

```sh
vp run check-data datasets/artist-a.json   # 上げる前の検査（スクリプト名は案）
cf r2 objects put datasets/artist-a.json --bucket-name <バケット名> --file datasets/artist-a.json --content-type application/json
cf r2 objects list --bucket-name <バケット名> --prefix datasets/
cf r2 objects delete datasets/artist-a.json --bucket-name <バケット名> --force
```

- **ログイン:** 手元は `cf auth login`。CI は PR #1 と同じく `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` を読む。CI のトークンには R2 を読む権限を足す。
- **検査は上げる前とビルドの2回:** R2 は中身を見ずに保存するので、上げる前の検査を飛ばしても、ビルドで同じ検査をして止める。動いている版は前のデータのまま残る。
- **再ビルド:** PR #1 の Deploy のワークフローは手動実行（本番か検証を選ぶ）ができるので、上げたあとはこれを回す。
- **版番号:** 管理API が返すはずだった版番号はなくす。どれがいつ上がったかは、R2 の一覧の更新日時で分かる。

### ビルド時の読み込み

1. 手元で検査したデータセットを、cf CLI で R2 の `datasets/{artistId}.json` に上げる。
2. ビルド（GitHub Actions）の最初に、`cf r2 objects list` と `cf r2 objects get` で全歌手のデータセットを取ってきて、Valibot で検査してから `src/data/` に書き出す。だめならビルドを止める。
3. `vp run build` で画面と Worker を作る。曲の一覧などを事前生成し、オッズもデータのまま埋め込む。ルームの Durable Object も同じファイルを読む。
4. 公開する。公開すると Durable Object が作り直され、WebSocket がいったん切れる（端末は自動でつなぎ直す）ので、ゲームの最中には公開しない。

## 9. テスト方針と開発ツール

### 道具（2026-12-04 時点）

| 道具 | 版 | 使い方 |
| --- | --- | --- |
| Vite+（`vp`） | 1.9.0 | 開発、検査、テスト、ビルドのコマンドを1つにまとめる。Vitest、oxlint、oxfmt、tsrs が入っている |
| pnpm | 12.26.0 | パッケージ管理。`package.json` の `packageManager` で版を固定する |
| Vitest | 5.1.2（Vite+ に同梱） | 単体テストとモデルのテスト |
| @xstate/test | 2.0.0-beta.5 | モデルベースのテスト。fast-check と xstate 6 が要る |
| model-based-testing の Skill | `statelyai/skills` | XState の作者の Stately が出しているテストの書き方。中身を読んで下の方針にした |
| @mizchi/mutator | 0.5.7 | ミューテーションテスト。コードをわざと壊して、テストが落ちるかを見る |
| react-doctor | 0.9.23 | React のコードの問題（無駄な描き直し、effect の誤用など）を見つける |
| tsrs | 7.1.0（ベータ） | 速い型検査。`vp check` と `typecheck` で使う |
| Playwright | 最新 | モデルのテストを本物の画面で流すとき（`@xstate/test/playwright`） |

Skill は開発するパソコンで `npx skills add statelyai/skills --skill model-based-testing` で入れる。

### コマンド

| コマンド | すること |
| --- | --- |
| `vp install` | 依存を入れる（pnpm） |
| `vp dev` | 開発サーバー（Workers の中で動く） |
| `vp check` | 書式、lint、型をまとめて検査 |
| `vp test` | 単体テストとモデルのテスト（Node だけで動く分） |
| `vp run typecheck` | `tsrs --noEmit` |
| `vp run test:mutation` | `mutator --since main --reporter agent`。変えたところだけ壊して試す |
| `vp run doctor` | `react-doctor --scope changed --base main --no-score --no-telemetry` |
| `vp run test:e2e` | Playwright でモデルのテストを画面に流す |
| `vp run build` | 画面と Worker を作る |

### テストの層

| 層 | 何を | どう | 速さ |
| --- | --- | --- | --- |
| ルール | `RoomCore`（機械、賭けの台帳、締め切り、取り消し） | @xstate/test のモデルを Node で流す。偽の時計 | 速い、毎回 |
| 計算 | 払い戻し、順位、データセットの検査 | Vitest の単体テスト | 速い、毎回 |
| 端末の状態 | Jotai の atom（`cardStackAtom`、`spendableAtom`、`screenAtom`、つなぎ直しの突き合わせ） | Vitest で store を作り、メッセージを `store.set` して確かめる | 速い、毎回 |
| 画面 | ユーザーが見て押せるもの（6.6 の表） | 同じモデルを `createPlaywrightSut` で本物の画面に流す | 遅い、PR ごと |
| テストの強さ | 上の全部 | @mizchi/mutator | 変えたところだけ |

### モデルベースのテストの書き方（Skill から）

1. **モデルは要件から書く:** 要件定義書の状態遷移と例外の表から書き、コードを見て書かない。コードから取った部分には印を付け、ユーザーに確かめる。
2. **見えるものと押せるものだけ:** ユーザーが行き来する画面のまとまりごとに1つのモデルにする。ルームの進行（参加者の目）、司会者モード、つながりの3つを考えている。
3. **要件の番号を付ける:** `schemas` に `meta: types<{ requirements?: string | string[] }>()` を宣言し、遷移ごとに `meta.requirements` で要件定義書の F 番号や例外の番号を書く。
4. **行き先は書いたとおりに:** `target` は遷移の中に直接書き、関数の遷移は `if` から始める。図に分かれ道が描かれるようにするため。
5. **分かれ道ごとに違う状態へ:** 関数の遷移は、分かれ道が何本あってもカバレッジの印が1つなので、片方だけ通っても「通った」になる。分かれた先を違う状態にし、`stateNodes: 1` で確かめる。
6. **モデルを先に見せる:** Stately でモデルを図にし、ユーザーに確かめてから、画面につなぐ部分（SUT）を書く。変えるたびに図を見せる。
7. **同じ形で比べる:** `projectModel(snapshot)` と `read()` は同じ形を返し、画面に見えるものだけを入れる。すぐ消える通知（Toast）は入れない。
8. **毎回同じところから:** SUT は `create()` で新しいルームを作ってから始め、`settle()` で画面が落ち着くのを待つ。
9. **入力は種類で:** チップの額は `cases` で「残高で足りる」「足りない」のように種類で書き、具体的な値は SUT が決める。
10. **増え続ける値を区切る:** 賭けの数や曲数のように増える context は `stopWhen` で区切る。画面につなぐ前に、SUT なしで道の数を数え、テストの時間の見当を付ける。
11. **道を全部通す:** CI では `pathGenerator: 'simple'` の `testPaths` を流し、`assertTestCoverage(coverage, { transitions: 1, stateNodes: 1, unknown: 'fail', sutComparisons: 1 })` で、全部の遷移と状態を通り、画面との比較が1回以上あったことを確かめる。
12. **時間と順番:** 締め切りの猶予や、届く順番が効くところは `propertyTest` で試す。`commands.advance` で偽の時計を進め、`temporal`（`respond`、`sometimes`）で「BETスタートのあと、いつかは必ず締め切りになる」を、`reachable` で「どの局面からも結果発表に行ける」を確かめる。
13. **同時の操作:** 2人の同時タップと、司会者2人の同時の操作は `runParallelPropertyCommands` で流し、`checkLinearizable` で、どの順に1つずつ処理したことにしても説明が付くかを確かめる。
14. **落ちた道を残す:** `@xstate/test/vitest` の `it.model` と `it.paths` で書くと、落ちた道が保存され、次に先に流れる。カバレッジは Skill の `scripts/coverage-viewer.mjs` で図に色を付けて見る。

古い E2E テストはないので、Skill の「E2E を置き換える」手順（突き合わせの台帳）はいまは使わない。

**必ず通す道（例）:** 参加して開始する、BETスタートから締め切りを経て開示する、締め切りから3秒以内と過ぎてからの賭け、残高を超える同時のタップ、取り消し（自分の最後の1枚、他人の分は外せない）、中断して曲名表示に戻る、開示の取り消し、デモの出入りで本番が変わらない、開始後の参加の拒否、司会者2人の同時の操作、つなぎ直して送信中の操作を突き合わせる。

### 単体テストとミューテーションテスト

- 払い戻し、順位、データセットの検査は、純粋な関数にして Vitest で書く。
- mutator は `--since main` で変えたファイルだけを壊す。落ちなかった壊し方が出たら、テストを足すか、要らないコードを消す。出力の `.mutator/` は `.gitignore` に入れる。
- react-doctor は PR ごとに変えたところだけを見る。

## 10. AIで書く準備

AI は学習した古い書き方（XState v5 など）で書きがちなので、書く前に各ライブラリの公式の資料を読ませる。リポジトリの AGENTS.md に、下の資料の場所と入れる Skill をまとめて書いておく（案）。Skill や MCP を入れるのは、開発するパソコン側の準備。

| ライブラリ | AI に読ませる資料 | 入れる Skill など | 気をつけること |
| --- | --- | --- | --- |
| XState v6 | パッケージに同梱の資料（`node_modules/xstate/docs/agents.md` から） | Stately の `xstate-v6`（`statelyai/skills`） | 版は 6.0.0-beta.8 に固定。Context7 の XState の資料は v4 と v5 が中心なので頼らない |
| @xstate/test | 同梱の `README.md` と `node_modules/xstate/docs/model-based-testing.md` | Stately の `model-based-testing`（`npx skills add statelyai/skills --skill model-based-testing`） | ベータ。13章の未確認の項目を先に確かめる |
| Jotai | 公式の資料（v3） | 専用の Skill はない | v2 の書き方（`jotai/utils` の `atomFamily`）と混ざりやすい |
| React Aria Components | 公式の llms.txt と、各ページの Markdown 版 | 公式の MCP サーバー（`@react-aria/mcp`）と Agent Skill | 通知（Toast）は試験段階 |
| TanStack Start、TanStack Router | パッケージに同梱の Skill、公式の llms.txt | `@tanstack/intent` で同梱の Skill の読み方を AGENTS.md に書く | 以前の作り（Vinxi のころ）や Next.js の書き方と混ざりやすい。同梱の Skill を正とする |
| Hono | 公式の llms.txt | 公式の Skill（`honojs/skills`）と Hono CLI | なし |
| Valibot | 公式の llms.txt | 公式の Skill（`open-circle/agent-skills`）と MCP サーバー | なし |
| PixiJS、@pixi/sound | 公式の llms.txt（v8.23） | 公式の Skill（`pixijs/pixijs-skills`） | @pixi/sound まで入っているかは未確認 |
| PartyServer、hono-party、PartySocket | 各パッケージの README | 専用の Skill はない | API が小さいので README で足りる |
| Cloudflare（Workers、Durable Objects、R2） | 公式の TanStack Start の手引きと Durable Objects の資料 | 公式の Skill 集（`cloudflare/skills`） | 手引きと TanStack の同梱の Skill が食い違ったら TanStack 側を正とする |
| Vite+、mutator、react-doctor | 各パッケージの README | なし | 新しい道具なので、使う前に README で今の版のコマンドを確かめる |

## 11. 無料プランの上限（2026-12-04 時点）

上限を超えると、その種類の操作が UTC 0 時（日本時間 9 時）までエラーになる。課金はされない。

| 対象 | 無料枠 | このゲームでの見込み |
| --- | --- | --- |
| Workers のリクエスト | 10万/日。静的ファイルの配信は数えない | 画面はほぼ静的ファイルなので API の分だけ |
| Workers の CPU 時間 | 10ミリ秒/リクエスト、メモリ 128 MB | 重い計算は端末でするので収まる |
| Durable Objects のリクエスト | 10万/日。WebSocket の受信は20通で1リクエスト、送信は数えない | 1曲で約10リクエスト（4章） |
| Durable Objects の稼働時間 | 13,000 GB-s/日 | Hibernation API なら待ち時間は数えない |
| Durable Objects の保存 | 5 GB、読み取り500万行/日、書き込み10万行/日 | ルームの状態は小さい |
| R2 | 10 GB-月、書き込み系100万回/月、読み取り系1,000万回/月 | cf CLI で上げる分とビルド時の読み込みだけ |
| 静的ファイル | 1つの版に2万ファイル、1ファイル 25 MiB まで | 音のファイルも収まる |

## 12. 既存リポジトリ（PR #1）との整合

PR #1 の Hono の Worker を土台にし、TanStack Start の画面とルームの Durable Object を足して、1つの Worker にまとめるのを勧める。PR #1 には、Cloudflare Workers の土台（Hono、`cf`、`cloudflare.config.ts`）、`/api/*` だけ Worker を動かす設定、ログとエラーの扱い、連打対策、GitHub Actions の検査とデプロイ、本番と検証の2環境がある（2026-12-04 時点、未マージ）。

| 食い違い | 合わせ方（案） |
| --- | --- |
| 画面（PR #1 は静的 HTML） | TanStack Start の画面を配る。入口の `src/server.ts` は `/parties/*` だけを Hono と hono-party に渡し、残りを TanStack Start に渡す |
| PR #1 の /api/health と /api/client-errors | 消す（12/4 決定）。ロガーと連打対策のバインディングは TanStack Start のミドルウェアで使い、Hono は WebSocket の受け口だけに残す |
| Durable Object | PR #1 の Worker にルームの Durable Object を足す |
| デプロイの道具（PR #1 は `cf`） | `cf` にそろえ、Wrangler は使わない（12/4）。TanStack Start の公式の手順は `@cloudflare/vite-plugin` を使い、その設定は Wrangler の形。PR #1 は `cf` の中のバンドラー用に `wrangler.config.ts` を置いている。`cf build` と `cf deploy` でこのビルドを出せるかは未確認で、試作で最初に確かめる |
| CI のコマンド | GitHub Actions のコマンドを `vp check`、`vp test`、`vp run build` にそろえる |
| フォルダ構成 | 下のとおり |

```
src/
  server.ts        入口（/parties/* は Hono と hono-party へ、残りは TanStack Start へ。Room を書き出す）
  start.ts         TanStack Start の共通のミドルウェア（リクエスト ID、ログ、見出し、大きさと連打の制限、CSRF の対策）
  routes/          画面（TanStack Start）
  client/          Jotai の atom、PartySocket、PixiJS の演出
  server/          サーバー関数（ルームを作る、参加する）、ロガー、Room（Durable Object）、RoomCore（機械と台帳）
  shared/          Valibot の定義、払い戻しの計算、型
  data/            ビルド時に R2 から書き出すデータセット
scripts/           データの検査（check-data）と、ビルドで R2 から取ってくるスクリプト
test/
  model/           @xstate/test のモデルと SUT
```

## 13. 設計の未決と未確認

- `@xstate/test/vitest` の `it.model` が Vitest 5 で動くか。
- mutator が Cloudflare の Workers のテスト環境で動くか。動かなければ、RoomCore と計算だけを Node で壊す。
- Cloudflare の Vitest の環境（workers pool）が Vitest 5 に対応しているか。
- Vite+ 1.9 で React が二重に読み込まれないか。
- tsrs が Workers の型と XState v6 の型を正しく読めるか。だめなら `tsc` に戻す。
- @xstate/test beta.3 の既知の問題（`/paths` からの `failures`、Playwright 1.64 の型、関数の遷移のカバレッジ）が beta.5 で直っているか。
- `cf build` と `cf deploy` で TanStack Start と Vite のビルドを出せるか。`@cloudflare/vite-plugin` が読む Wrangler 形式の設定と、`cloudflare.config.ts` をどう両立させるか。
- `cf r2 objects get` の出力の形（中身だけか、見出しも付くか）。ビルドで取ってくるスクリプトの書き方に効く。
- CI の API トークンに R2 を読む権限を足したとき、`cf r2 objects list` と `get` がそのまま通るか。
- CSP を付けるとき、TanStack Start が埋め込む script と PixiJS が動くか。初版は付けない。
- 共通のミドルウェアで `next({ context })` に入れた `requestId` と `log` が、サーバー関数の handler の context まで届くか、その型をどこで宣言するか。届かなければ `getRequestHeader('cf-ray')` から作り直す。
- 共通のミドルウェアで、next() が返した応答の見出しをその場で書き換えられるか。だめなら応答を写して返す。
- サーバー関数の中で投げた例外が、共通のミドルウェアの catch まで届くか。Start が中でエラーの応答に変えるなら、状態の番号でログの重さを決める。
- サーバー関数の呼び出しに Content-Length が付くか。付かないと 413 になる。
- ルームの onConnect で受け取ったリクエストに cf-ray が残るか。
- Workers Logs の画面で、Ray ID から自分の JSON のログを引けるか。
- 手元の開発（Vite の Cloudflare プラグイン）のリクエストに `cf-ray` が付くか。付かなければ UUID になる。
