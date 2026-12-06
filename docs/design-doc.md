# パーティーゲーム デザインドック（歌詞ワード・ベッティング）

> 元の文書: <https://claude.ai/artifact/GuT8xVuJ7B9Wdu7u6wZRrw>（2026-12-04 時点の内容をそのまま写したもの。食い違ったら元の文書を確かめる）

Dec 4, 2026 · @谷口昂太郎

この文書は「どう作るか」をまとめる。何を作るか（ルール、画面、ユーザーに見える状態遷移、例外、決まったこと）は [要件定義書](https://claude.ai/artifact/7yb1pZo9sqZwiREuM9UGRE) が正で、食い違ったら要件定義書に合わせてこちらを直す。版は 2026-12-04 時点の npm の最新版。「案」は試作で確かめるまでの仮置き。

> **実装に合わせて更新（12/4）: Hono をやめ PartyServer の routePartykitRequest で受ける、ほか**
>
> - WebSocket は Hono と hono-party を使わず、`src/server/party.server.ts` から PartyServer の `routePartykitRequest` を直接呼んで受ける。
> - 参加証は WebSocket の URL のクエリ（`?memberId=&token=`）で送り、ルームが `onConnect` で確かめる。合わなければ 4001 で閉じる。
> - メッセージはスナップショット方式にした。賭け以外が変わるたびに、同じ `room.snapshot` を全員に配る。
> - 音は @pixi/sound を使わず、Web Audio でその場で作る。PixiJS 8 はコインの雨のときだけ遅れて読み込む。
> - 公開は GitHub Actions ではなく Cloudflare の GitHub 連携（Workers Builds）で、main に入ると本番へ出る。CI は検査だけ。
> - データセットは `src/data/*.json` を Vite の仮想モジュール `virtual:datasets` で Worker のビルドに埋め込む（画面には入れない）。元のファイルの置き場所は R2 をやめて Workers KV にした（12/5）。本物のデータセットはまだ上げていないので、いまは架空のサンプルを置いている。
> - ルームは作ったときのデータセットを Durable Object に置いて使い続ける。端末にはつないだときに答えを抜いて `room.data` で渡し、正解ワードは開示の局面（`view.answers`）でだけ送る。
> - 端末の atom は `src/client/atoms.ts` の1つのファイルにまとめ、`atoms.xxx` と書く（名前に `Atom` を付けない）。
> - サーバーの中を RoomCore、ルームの機械、デモの機械、賭けの台帳に分け、12章のフォルダ構成を実際の形にした。

## 1. 全体の形

画面とサーバー関数（TanStack Start）、WebSocket（PartyServer）、ルームの Durable Object を1つの Worker にまとめる。データセットはビルドのときに Worker に埋め込み（ルームは作ったときのものを自分で持ち、端末へは答えを抜いて渡す）、元のファイルは Workers KV に置く（本物をまだ上げていないので、いまはリポジトリの架空のサンプル）。Hono は使わない（12/4 決定）。すべて Cloudflare の無料プランで動かす。

```mermaid
flowchart LR
  subgraph Phone["スマホ（各参加者）"]
    UI["React 19 + React Aria"]
    Store["Jotai store（ルームごと）"]
    Pixi["PixiJS（結果発表と最終結果の演出、遅れて読む）"]
    Sound["Web Audio（効果音）"]
    Sock["PartySocket"]
    UI --- Store
    Store --- Sock
    UI --- Pixi
    UI --- Sound
  end
  CLI["手元の PC（データの検査と cf CLI）"]
  subgraph Worker["Cloudflare Worker（1つ）"]
    Entry["src/server.ts（入口、パスで振り分ける）"]
    Party["src/server/party.server.ts（routePartykitRequest、/parties/*）"]
    Start["TanStack Start（共通のミドルウェア、画面、サーバー関数）"]
    subgraph DO["Room（Durable Object、ルームごと）"]
      Core["RoomCore（ルームとデモの機械、賭けの台帳）"]
      SQL[("SQLite（KV の room と data）")]
      Alarm["アラーム（締め切り）"]
    end
    Entry -->|"/parties/*"| Party
    Entry -->|残りすべて| Start
    Party --> DO
    Start -->|ルームを作る、のぞく、参加する| DO
  end
  KVStore[("Workers KV（歌手ごとのデータセット）")]
  GH["GitHub（main）"]
  WB["Workers Builds（vp run build、cf deploy --prebuilt）"]
  Sock <-->|WebSocket| Entry
  UI -->|HTTP、サーバー関数| Entry
  CLI -->|cf kv keys put| KVStore
  GH -->|マージで始まる| WB
  WB -->|"pull-data（本物を上げたら）"| KVStore
  WB -->|公開| Worker
```

- **Worker は1つ:** 入口は自前の `src/server.ts` で、パスで振り分けるだけにする。`/parties/*`（WebSocket）は `src/server/party.server.ts` の `routeParty` が PartyServer の `routePartykitRequest` でルームの Durable Object へつなぎ、残りはすべて TanStack Start に渡す。ルームを作る、のぞく、参加するは TanStack Start のサーバー関数で受ける。ルームの Durable Object のクラスもここから書き出す。事前生成したページと JS・CSS は静的ファイルとして配るので、Worker のリクエスト数を使わない。データセットはビルドで埋め込み、Worker は Workers KV を読み書きしないので、KV のバインディングは要らない（読むのはビルドの前の `pull-data` だけ）。
- **Hibernation:** WebSocket は Hibernation API を使い（`static options = { hibernate: true }`）、待っている間は稼働時間として数えない。
- **RoomCore を分ける:** 進行のルール（ルームの機械、デモの機械、賭けの台帳、締め切りの確かめ）は Durable Object に依存しない純粋なクラス `RoomCore`（`src/server/room-core.ts`）に置く。時計と ID の作り方は外から渡す。Durable Object（`src/server/room.server.ts`）は WebSocket と保存とアラームをつなぐ薄い橋にする。こうすると、ルールのテストが Node だけで速く回る（9章）。
- **端末は表示に専念:** 端末は届いた局面を Jotai に入れて画面を出す。払い戻しはサーバーが計算して残高に入れ、端末は同じ式（`src/shared/payout.ts`）で、開示の局面に載った正解ワードから開示の結果の表示を作る。演出は端末の中で完結し、サーバーを通るのは参加、局面の切り替え、タップ1回ごとの賭けだけ。

### 呼び出しの分け方（12/4）

画面から普通に POST するものは TanStack Start のサーバー関数にし、WebSocket だけを PartyServer の `routePartykitRequest` で受ける。

| 呼び出し | 受け口 | 理由 |
| --- | --- | --- |
| ルームを作る、のぞく、参加する（画面からの POST） | TanStack Start のサーバー関数（`src/server/rooms.functions.ts` の `createRoom`、`peekRoom`、`joinRoom`） | 画面のコードから関数として呼べ、引数と戻り値に型が付く。URL と呼び出しの型を別に保たなくてよい |
| データセットを上げる、一覧を見る、消す | アプリには作らない。手元から `cf kv keys put`、`list`、`delete` で Workers KV を直接操作する | 上げるのは自分1人で、手元の PC からだけ。アプリに口と認証を作らない（12/4 決定。置き場所は 12/5 に R2 から KV に変えた） |
| 再ビルドと公開 | Cloudflare の GitHub 連携（Workers Builds）。main にマージすると本番へ出る。出し直すときは Workers Build を再実行する | アプリから起動する口は作らない |
| ルームの WebSocket | `src/server/party.server.ts` の `routeParty`（PartyServer の `routePartykitRequest`、`/parties/room/{code}`） | PartyServer の公式の関数を入口から直接呼べば足りるので、Hono は置かない（12/4 決定） |
| 賭け、司会者の操作 | WebSocket のメッセージ | 変えない |

- **POST を明示する:** サーバー関数の既定は GET で、GET は中身を URL の `?payload=` に載せる。作る、のぞく、参加するは `createServerFn({ method: "POST" })` にする。違うメソッドで来ると 405 になる。
- **検査は Valibot のまま:** `.validator()` は Standard Schema を受けるので、Valibot の定義（`src/shared/rules.ts` の `SettingsSchema`、`src/shared/protocol.ts` の `JoinRoomInputSchema`）をそのまま渡す。
- **Durable Object へは `cloudflare:workers` から:** サーバー関数の中では `import { env } from "cloudflare:workers"` でルームの Durable Object に届く。PartyServer の `getServerByName` で部屋番号のスタブを取り、RPC で `create`、`peek`、`join` を呼ぶ。

```ts
// src/server/rooms.functions.ts（抜粋）
import { createServerFn } from "@tanstack/react-start";
import { env } from "cloudflare:workers";
import { getServerByName } from "partyserver";
import { JoinRoomInputSchema, type JoinRoomResult } from "../shared/protocol";
import { SettingsSchema } from "../shared/rules";
import type { Room } from "./room.server";

const roomOf = (code: string) => getServerByName(env.ROOM as DurableObjectNamespace<Room>, code);

/** ルームを作り、4桁の部屋番号を返す。 */
export const createRoom = createServerFn({ method: "POST" })
  .validator(SettingsSchema)
  .handler(async ({ data, context }) => {
    for (let i = 0; i < CODE_TRIES; i++) {
      const code = randomCode();
      const room = await roomOf(code);
      if (await room.create(data)) {
        context.log.info("room created", { room: code });
        return { code };
      }
    }
    throw new Error("no free room code");
  });

/** ニックネームとチームを登録して、参加証を受け取る。ゲームが始まっていれば断られる。 */
export const joinRoom = createServerFn({ method: "POST" })
  .validator(JoinRoomInputSchema)
  .handler(async ({ data: { code, ...member }, context }): Promise<JoinRoomResult> => {
    const room = await roomOf(code);
    const result = await room.join(member);
    context.log.info("room join", { room: code, result: "error" in result ? result.error : "joined" });
    return result;
  });
```

- **部屋番号:** 4桁の数字を乱数で引き、使われていれば引き直す（5回まで）。閉じたルーム、12時間操作のないルーム（数えるのは保存した操作。却下した操作や `ping` は数えない）、誰も入らないまま10分たったルームの番号は使い直してよく、そのときは前のルームの接続を 4001 で閉じて作り直す。
- **のぞく:** `peekRoom` は、参加する前にチームを選ぶため、局面とチームごとの人数を返す。ルームがなければ `notFound()` を投げ、それを呼んだ `/room/$code` の loader が「ルームが見つかりません」を出す。

### 入口と WebSocket（12/4）

入口の `src/server.ts` はパスで振り分けるだけにする。`/parties/*` は `src/server/party.server.ts` の `routeParty` に渡し、残りはすべて TanStack Start に渡す。Hono は使わない。画面とサーバー関数に共通でかけるものは、TanStack Start の `src/start.ts` のミドルウェアに置く（下の「共通のミドルウェア」）。

```ts
// src/server.ts
import handler from "@tanstack/react-start/server-entry";
import { routeParty } from "./server/party.server";

// ルームの Durable Object。cloudflare.config.ts の exports と同じ名前で書き出す
export { Room } from "./server/room.server";

export default {
  fetch(request, env) {
    // WebSocket はルームへ（Start のミドルウェアは通らない）
    if (new URL(request.url).pathname.startsWith("/parties/")) return routeParty(request, env);
    // 画面とサーバー関数は Start へ。2 つめの引数はリクエストの設定として読まれるので、Workers の env は渡さない
    return handler.fetch(request);
  },
} satisfies ExportedHandler<Env>;
```

```ts
// src/server/party.server.ts
import { routePartykitRequest } from "partyserver";
import { RoomCodeSchema } from "../shared/rules";
import * as v from "valibot";
import { rateLimited } from "./common.server";
import { makeLog, requestIdOf } from "./log.server";

export async function routeParty(request: Request, env: Env): Promise<Response> {
  const response = await routePartykitRequest(request, env, {
    // Start のミドルウェア（CSRF の対策、連打対策）は WebSocket の接続を通らないので、ルームを起こす前にここで確かめる
    onBeforeConnect: async (req, lobby) => {
      if (!isSameOrigin(req)) return new Response("Forbidden", { status: 403 });
      if (!v.is(RoomCodeSchema, lobby.name)) return new Response("Not Found", { status: 404 });
      if (await rateLimited(req, env, makeLog(env, requestIdOf(req)))) return new Response(null, { status: 429 });
      return undefined;
    },
    // HTTP でルームを直接たたく口は使わない
    onBeforeRequest: () => new Response("Not Found", { status: 404 }),
  });
  return response ?? new Response("Not Found", { status: 404 });
}

function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  return origin !== null && origin === new URL(request.url).origin;
}
```

- **PartyServer の公式の関数を直接呼ぶ:** PartyServer の公式のパッケージで、フレームワーク向けは hono-party だけ。TanStack Start 向けのものは npm と PartyServer の資料に見当たらなかった（12/4）。hono-party の中身も partyserver の `routePartykitRequest` を呼ぶ薄いミドルウェアなので、Hono を置かずに入口から同じ関数を呼ぶ（12/4 決定）。
- **パスは `/parties/room/{code}`:** `routePartykitRequest` は `/parties/<バインディング名を kebab-case にしたもの>/<ルーム名>` を受ける。バインディング `ROOM` なら `room` になる（partyserver 0.5.10 のソース）。パスが合わず何も返らなければ 404 にする。
- **つなぐ前に確かめる:** `onBeforeConnect` で、Origin が自分のサイトでない（Origin がないものも）なら 403、部屋番号が4桁の数字でなければ 404、連打対策（`API_RATE_LIMITER`、サーバー関数と同じ数え方）に当たれば 429 で断る。どれもルームの Durable Object を起こす前に止まる。参加証はここでは見ず、ルームが `onConnect` で確かめる（8章）。
- **ルームへ HTTP では入れない:** ルームに `onRequest` を書かないと PartyServer は 404 を返すが、それでも Durable Object を起こしてリクエストを1つ使う。入口の `onBeforeRequest` で断れば使わない。ルームを作る、のぞく、参加するは、サーバー関数から Durable Object を直接呼ぶので、この経路を通らない。
- **Start には request だけを渡す:** Cloudflare の手引きは `fetch: handler.fetch` をそのまま書くが、Start は2つめの引数をリクエストの設定（`context` など）として受け取る。Workers の env を渡さないよう、request だけを渡す。

### 共通のミドルウェア（12/4）

画面とサーバー関数に共通でかけるものは、`src/start.ts` の `requestMiddleware` に置く。リクエストのミドルウェアは画面の描画とサーバー関数の両方で動き、`handlerType` で画面（`router`）かサーバー関数（`serverFn`）かを見分けられる。

```ts
// src/start.ts
import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start";
import { env } from "cloudflare:workers";
import { decorate, logResponse, serverFnRejection } from "./server/common.server";
import { makeLog, requestIdOf } from "./server/log.server";

// 画面とサーバー関数に共通でかける: リクエスト ID、1 リクエスト 1 行のログ、見出し、サーバー関数の大きさと連打の制限
const common = createMiddleware().server(async ({ next, request, pathname, handlerType }) => {
  const requestId = requestIdOf(request);
  const log = makeLog(env, requestId);
  // パスだけを書き、クエリは書かない（GET のサーバー関数は中身を ?payload= に載せるため）
  const route = { method: request.method, path: pathname };
  const started = Date.now();

  try {
    if (handlerType === "serverFn") {
      const status = await serverFnRejection(request, env, log);
      // 投げた Response を Start はそのまま応答にする（サーバー関数なら呼び出し側で例外になる）
      if (status !== undefined) throw decorate(new Response(null, { status }), requestId);
    }
    const result = await next({ context: { requestId, log } });
    decorate(result.response, requestId);
    logResponse(log, { ...route, status: result.response.status, ms: Date.now() - started });
    return result;
  } catch (error) {
    if (error instanceof Response) logResponse(log, { ...route, status: error.status, ms: Date.now() - started });
    else log.error("request failed", error, route);
    throw error;
  }
});

const csrf = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
});

export const startInstance = createStart(() => ({
  requestMiddleware: [common, csrf],
}));
```

```ts
// src/server/common.server.ts（抜粋）
export const SERVER_FN_MAX_BYTES = 16 * 1024;

// 静的ファイルは Worker を通らないので、同じものを public/_headers でも付ける
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Strict-Transport-Security": "max-age=15552000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  // 既定の no-referrer だと自分のサイト内の呼び出しにも Referer が付かず、CSRF 対策の最後の手がかりが消える
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

/** サーバー関数を読む前に止める理由（状態の番号）。POST は Content-Length で大きさを見る（ないときも 413）。 */
export async function serverFnRejection(request: Request, env: Env, log: Log): Promise<number | undefined> {
  if (request.method === "POST") {
    const length = request.headers.get("content-length");
    if (length === null || !(Number(length) <= SERVER_FN_MAX_BYTES)) return 413;
  }
  return (await rateLimited(request, env, log)) ? 429 : undefined;
}

/** 連打対策。接続元の IP ごとに数え、バインディングの障害では止めずに通す（fail open）。 */
export async function rateLimited(request: Request, env: Env, log: Log): Promise<boolean> {
  try {
    const key = request.headers.get("cf-connecting-ip") ?? "unknown";
    return !(await env.API_RATE_LIMITER.limit({ key })).success;
  } catch (error) {
    log.warn("rate limiter unavailable", { error: String(error) });
    return false;
  }
}

/** 1 リクエスト 1 行のログ。Start はサーバー関数の例外を 500 の応答に変えるので、重さは状態の番号で決める */
export function logResponse(log: Log, fields: { method: string; path: string; status: number; ms: number }): void {
  if (fields.status >= 500) log.error("request failed", undefined, fields);
  else if (fields.status >= 400) log.warn("request rejected", fields);
  else log.info("request", fields);
}
```

- **CSRF の対策は自分で入れる:** `src/start.ts` がないときは、TanStack Start がサーバー関数に CSRF の対策を自動で入れる。`src/start.ts` を置くとこれが外れ、開発中に警告が出るだけになる。あとでミドルウェアを足したときに静かに外れないよう、最初から自分で書いておく。
- **止めるときは Response を投げる:** 413 と 429 は、見出しとリクエスト ID を付けた Response を `throw` して返す。Start はミドルウェアから投げられた Response をそのまま応答にする（start-server-core 1.169.45 の `createStartHandler`）。
- **連打対策の数え方:** `API_RATE_LIMITER` は `cloudflare.config.ts` で接続元の IP ごとに 60 秒 600 回にしている。会場の Wi-Fi では全員が同じ IP になるので多めにしてある。WebSocket の接続も、入口の `onBeforeConnect` で同じ `rateLimited` を通す。
- **ログの重さは状態の番号で:** Start はサーバー関数の中で投げた例外を 500 の応答に変えるので、ミドルウェアの catch には来ない。1行のログは 5xx を `error`、4xx を `warn`、ほかを `info` で書く。
- **context は handler まで届く:** `next({ context: { requestId, log } })` で入れた値は、サーバー関数の handler の `context` で読める（`rooms.functions.ts` の `context.log`）。型は生成される `src/routeTree.gen.ts` が `startInstance` から付ける。
- **静的ファイルには届かない:** 事前生成した HTML と JS・CSS は Worker を通らずに配られるので、このミドルウェアはかからない。そちらの見出しは `public/_headers` で同じものを付ける。
- **WebSocket にも届かない:** `/parties/*` は入口で `routeParty` に渡すので、Start のミドルウェアを通らない。接続の確かめは `routePartykitRequest` の `onBeforeConnect` でする。

### リクエスト ID とログ（12/4）

どのリクエストのログも、同じリクエスト ID で1本につながるようにする。

```ts
// src/server/log.server.ts（抜粋。createLogger は同じファイルにあり、JSON のオブジェクトで出す）

/** 端末が好きな値を名乗れないよう、外から来た X-Request-Id は読まない。手元の開発で cf-ray がなければ UUID。 */
export const requestIdOf = (request: Request): string => request.headers.get("cf-ray") ?? crypto.randomUUID();

/** 共通のミドルウェア、サーバー関数、ルームで同じ項目のロガーを作る */
export const makeLog = (env: Env, requestId: string): Log =>
  createLogger(env.LOG_LEVEL, {
    requestId,
    environment: env.ENVIRONMENT,
    version: env.CF_VERSION_METADATA?.id,
  });
```

- **ID は Ray ID:** Cloudflare が付ける `cf-ray` から作り、外から来た `X-Request-Id` は読まない。端末が好きな値を名乗れないようにするため。端末に返る `CF-Ray` の見出しやダッシュボードの値と同じになる。手元の開発で `cf-ray` がなければ UUID。
- **画面とサーバー関数:** 共通のミドルウェアが1リクエスト1行を書く。サーバー関数の中で書くログは、ミドルウェアが context に入れた `log` を使い、部屋番号を `room` に入れる（`room created`、`room join`）。
- **ルーム:** ルームの Durable Object の中ではログを書かない。ルームに関わる出来事は、サーバー関数が部屋番号を付けて書く。WebSocket の入口（`routeParty`）で書くログは、接続のリクエストの `cf-ray` から作ったロガーを使う。
- **Workers のログとのつながり:** Workers Logs は `console.log` した JSON を項目ごとに分けて索引するので（公式の説明）、`requestId` や `status` で絞り込める。Cloudflare は呼び出しごとのログ（メソッド、URL、状態）も自動で残す。
- **書かないもの:** パスだけを書き、クエリは書かない。GET のサーバー関数は中身を `?payload=` に載せるため。参加証とニックネームも書かない。

### 残すもの、外すもの（12/4）

Hono をやめたあと、PR #1 と前の案の仕組みをどこに置くかを決めた。TanStack Start（start-client-core 1.170.39、start-server-core 1.169.45）、partyserver 0.5.10 のソースと、TanStack と Cloudflare の公式の資料で確かめた。

| 仕組み | 残すか | 置き場所 | 理由と注意 |
| --- | --- | --- | --- |
| リクエスト ID | 残す | `src/start.ts` の共通のミドルウェア（`requestIdOf` は `src/server/log.server.ts`） | `cf-ray` から作る。応答に `x-request-id` を付ける |
| 1リクエスト1行のログ | 残す | 同上（`logResponse` は `src/server/common.server.ts`） | `createLogger` で、メソッド、パス、状態、かかった時間を書く。5xx は `error`、4xx は `warn`。Response でない例外は中身を書いてから投げ直す |
| セキュリティの見出し | 残す | 同上（`SECURITY_HEADERS` は `src/server/common.server.ts`）。静的ファイルは `public/_headers` | nosniff、X-Frame-Options SAMEORIGIN、HSTS を付ける。Referrer-Policy は CSRF 対策の手がかりを残すため `strict-origin-when-cross-origin`。CSP は初版は付けない |
| 中身の大きさの上限 | 残す | 同上。サーバー関数の POST だけ | Content-Length が 16KB を超えるか、ないときは 413。読む前に止める |
| 連打対策（`API_RATE_LIMITER`） | 残す | 同上。サーバー関数と、`src/server/party.server.ts` の `onBeforeConnect`（WebSocket の接続） | PR #1 の処理とバインディングを移す。接続元の IP ごとに 60 秒 600 回まで。バインディングの障害では止めずに通す。ルームを作るたびに Durable Object を使うので、無料枠を守るために残す |
| CSRF の対策 | 残す | `createCsrfMiddleware`。サーバー関数だけ | 下の「CSRF の対策」 |
| Origin の確認 | 残す | `src/server/party.server.ts` の `onBeforeConnect` | CSRF の対策は WebSocket の接続を見ないため。Origin がない接続も断る |
| 部屋番号の形の確認 | 足す | 同上 | 4桁の数字でなければ、ルームの Durable Object を起こさずに 404 にする |
| WebSocket でない `/parties/*` を断る | 足す | `src/server/party.server.ts` の `onBeforeRequest` | ルームの Durable Object を起こさずに 404 にする |
| `/api/health`、`/api/client-errors` | 外す |  | 12/4 決定。端末のエラーを集める口はなくなる |
| Hono と hono-party（requestId、secureHeaders、bodyLimit、`@hono/structured-logger`、`onError`、`notFound` などのミドルウェアも） | 外す |  | Hono は使わない（12/4 決定）。役目は上の行の TanStack Start のミドルウェアと `src/server/party.server.ts` が持つ |

### CSRF の対策

サーバー関数は TanStack Start の `createCsrfMiddleware` で守る。

- **見るリクエスト:** `filter` に合うものすべて。メソッドも中身の形（フォーム、JSON、GET）も問わないので、どの形で来ても自分のサイトの画面からの呼び出しだけを通せる。
- **判定:** Sec-Fetch-Site があればそれだけで決める。なければ Origin、それもなければ Referer を見る。3つともなければ断る。
- **WebSocket は Origin で守る:** CSRF の対策は WebSocket の接続を見ない（Start に届かない）。参加証は WebSocket の URL のクエリで送り Cookie を使わないので、よそのサイトからつながれても参加証がなければ何もできない。Origin の確認は念のための二重の守り。

## 2. 使う技術

| 層 | 技術 | 役割 |
| --- | --- | --- |
| 画面 | React 19、Vite 8、TanStack Start 1.170（経路は中の TanStack Router が `src/routes` から作る）、TypeScript | データで決まるページ（曲の一覧など）はビルド時に事前生成する。ゲームの画面は端末だけで描く（`ssr: false`） |
| 画面の部品 | React Aria Components | ボタン、ダイアログ、通知の振る舞いと読み上げ。ワードのカードとチップも React Aria のボタンにする。見た目は自前の CSS |
| 端末の状態 | Jotai 3.1 と jotai-family 1.1、PartySocket | サーバーから届いた局面を入れ、そこから画面に要る値を作る（3章） |
| 進行のルール | XState 6.0.0-beta.8、サーバーのルームの中だけ | 6章の状態遷移図をそのままコードにする |
| メッセージの確認 | Valibot | API と WebSocket のメッセージの形を、端末とサーバーで同じ定義で確かめる |
| 演出 | PixiJS 8（結果発表のコインと最終結果の演出だけ、遅れて読む）、Web Audio API、CSS と Web Animations API、View Transitions（React の `<ViewTransition>` と TanStack Router） | 大量のコインと紙吹雪、その場で作る効果音、チップが飛んで積もる小さな動き、画面の切り替え（「演出と画面の切り替え」） |
| 端末への保存 | ブラウザ標準の HTTP キャッシュ、localStorage | 画面のファイル、参加証。PWA は作らない |
| API | TanStack Start のサーバー関数（画面からの POST） | データセットは API を通さず、Worker のビルドに埋め込み、端末へはルームが WebSocket で渡す。ルームを作る、のぞく、参加するは画面から関数として呼ぶ |
| 同期 | Durable Objects（SQLite）、WebSocket Hibernation API、PartyServer、PartySocket | ルームごとの局面、賭け、点数 |
| データ | `src/data/*.json` を Worker のビルドに埋め込む（`virtual:datasets`）。ルームは作ったときのものを Durable Object に置く。元のファイルは Workers KV | 歌手ごとのデータセットのJSON。本物をまだ上げていないので、いまは架空のサンプル |
| ビルドと公開 | Cloudflare の GitHub 連携（Workers Builds）、Vite+（`vp`）、`cf`、`@cloudflare/vite-plugin`、TanStack Start の事前生成 | 画面と Worker を1回のビルドで作り、1つの Worker として出す。GitHub Actions は検査だけ |
| 開発環境 | Node 24、pnpm 12.26、Vite+ 1.9 | コマンドは `vp` にまとめる（9章） |

### TanStack Start での組み立て

- **ビルド時のデータ:** `src/data/*.json` を、Vite の仮想モジュール `virtual:datasets`（`scripts/datasets-plugin.ts`）がビルドのときに Valibot で検査し、`datasets` と `dataVersion` として Worker に埋め込む（だめならビルドを止める）。画面からは読まない（答えを端末に配らないため）。ルームの Durable Object は作ったときにこれを自分の KV（キー `data`）に置き、そのルームではずっとそれを使う。端末にはつないだときに答えを抜いて `room.data` で渡すので、盤面と判定のデータはいつもそのルームのものにそろう。Workers KV から取ってくる手順は8章。
- **事前生成:** `tanstackStart({ prerender: { enabled: true } })` で、データで決まるページを HTML にする。経路に変数があるページ（`/room/$code` など）は対象にならない。
- **ゲームの画面:** ルームとゲームの経路は `ssr: false`。PixiJS と WebSocket は端末でしか動かないため。経路の loader（端末だけで動く）が、参加証があればそれを、なければ `peekRoom` でのぞいたルームを返す。参加したときと参加証を断られたときは、参加証を置くか消すかしてから `router.invalidate()` で loader を流し直す。部屋番号は経路の `params.parse`（`client/room-url.ts`）で確かめ、4桁の数字でなければ loader を流さずにその経路の「ルームが見つかりません」にする（サーバーの応答は 404）。`?perf=1` は経路の `validateSearch` で読み、ほかの値は捨てる。トップの入力で4桁がそろうと、この loader を `preloadRoute` で先に流しておく（読むだけなので、ルームは変わらない）。
- **Cloudflare への載せ方:** 設定は Vite+ の `defineConfig`（`vite-plus` から読む）に、`datasetsPlugin()`、`@cloudflare/vite-plugin`（`viteEnvironment: { name: "ssr" }`）、`tanstackStart()`、`@vitejs/plugin-react` を並べる。Worker の設定は `cloudflare.config.ts`（`cf` の形）に書き、プラグインがそこから読む。
- **Hono は使わない:** WebSocket は入口から PartyServer の `routePartykitRequest` を直接呼んで受ける（12/4 決定）。PR #1 の `/api/health` と `/api/client-errors` は外し、ログ、見出し、連打対策は TanStack Start のミドルウェアに移す（1章）。画面からの呼び出しはサーバー関数にそろえる。
- **キャッシュ:** 名前にハッシュが付く `/assets/*` の JS・CSS は `public/_headers` で `Cache-Control: public, max-age=31536000, immutable` にし、HTML は既定のままにする。音はその場で作るのでファイルがない。
- **AI での書きやすさ:** TanStack Start は版ごとに API の名前が変わってきたので、パッケージに同梱の Skill を正とする（10章）。

### 使うライブラリと大きさ

大きさは圧縮して gzip にかけた実測（2026-12-04）。端末が読む JavaScript は合計でおよそ 326KB、PixiJS をコインの雨の前に遅れて読むので、最初に読むのは約 156KB（どちらも、実測の値から使わなくなった @pixi/sound の 8KB を引いたもの）。

| 用途 | ライブラリ（版） | 端末での大きさ | 選んだ理由 | 気をつけること |
| --- | --- | --- | --- | --- |
| 画面 | React 19.3、react-dom | 69KB | ユーザーの決定。周りの部品がいちばんそろっている | なし |
| 画面のフレームワーク | `@tanstack/react-start` 1.170 | 約43KB | ビルド時のデータでページを事前生成でき、Workers に公式の手順で載る。経路に型が付く | ゲームの経路は `ssr: false` |
| 画面の部品 | `react-aria-components` 1.23 | 32KB 以下 | 振る舞いと読み上げが入っている。公式の MCP、Skill、llms.txt がある | 通知（Toast）はまだ `UNSTABLE_` の名前 |
| 端末の状態 | `jotai` 3.1、`jotai-family` 1.1 | 約4KB（core、`selectAtom`、`atomFamily` で実測 3.8KB） | 3章のとおり、届いた局面から画面ごとの値を作る式が多い | v3 で `atomFamily` は `jotai/utils` から `jotai-family` に移った |
| 進行のルール | XState 6.0.0-beta.8（サーバーだけ） | 0KB | 遷移を関数で書け、制限時間を状態の timeout で書ける | ベータ。7章の方針で書く |
| 同期 | PartyServer 0.5、PartySocket 1.3 | 4KB | ルーム単位の WebSocket と休止。切れたら自動でつなぎ直す。`routePartykitRequest` で入口から直接つなげる | `maxEnqueuedMessages: 0` で、切れている間の送信をためない |
| API の呼び出し | TanStack Start のサーバー関数（`createServerFn`） | 0KB（Start に含まれる） | 画面のコードから関数として呼べ、引数と戻り値に型が付く | 既定は GET なので POST を明示する |
| メッセージの確認 | Valibot 1.6 | 約1KB〜 | 使う関数だけが入る。Standard Schema で TanStack Start のサーバー関数と XState の両方に渡せる | エラーの文言は自前で日本語にする |
| コインの大量演出 | PixiJS 8.23 | 169KB | WebGL で大量のコインを描ける。1枚の canvas を命令で動かす | `@pixi/react` は使わない。結果発表と最終結果の演出を出すときに `import()` で遅れて読み込む（`src/client/effects/stage.ts`） |
| 音 | Web Audio API（ブラウザ標準） | 0KB | 音源のファイルを持たず、その場で作る（`src/client/effects/sound.ts`）。音源の入手先が未決のため | iPhone は最初のタップまで鳴らず、画面のロックやほかのアプリから戻ると止まる（interrupted）ので、参加ボタンとクリックのたびに、止まっていれば戻す |
| 動きの手触り | CSS と Web Animations API | 0KB | チップが飛んで積もる動きは数が少なく、ブラウザで足りる | 物足りなければ Motion の軽い版を足す |

12/5 の実測: 演出と画面の切り替えを足したあと、`/` で最初に読む JavaScript は gzip で 137.9KB（足す前は 137.4KB）。PixiJS は演出を出すときに読む（`stage` 87KB、WebGL の描き方 20KB、ほか 11KB。演出ごとの `hit` と `winner` は各 1.5KB 以下）。計測の表示（`perf`、1.3KB）は `?perf=1` のときだけ読む。

### 演出と画面の切り替え（12/5）

- **チップが飛ぶ（`effects/flight.ts`）:** 1回のタップで、額に応じた枚数（10 は1枚、50 は2枚、100 は3枚、500 は6枚。山に積む絵の枚数 `chip-layout.ts` の `SHOWN` と同じ）を少しずつずらして飛ばす。最後の1枚も 0.7 秒ほどで着く。カードの山には同じ枚数の絵が積まれ、飛んだチップが1枚着くたびに1枚ずつ現れて弾む。着くたびに音を鳴らす（続けて鳴るときは間引く）。却下されたチップ、つなぎ直したときに届いていなかったチップ（`atoms.returned`）、取り消したチップは、同じ枚数でカードから手元のトレイへ戻る。行き先は自チームの次のチップが積まれる場所（`ChipPile` の目印。山がなければ、`layoutPile` で1枚置いてみたときに最初の列が立つ足もと）で、飛んだ先と山が現れる場所がずれない。
- **カードと山（`chip-layout.ts`、`ChipPile.tsx`、12/5）:** 盤面はどの幅でも4列。カードは上にワードとオッズ、下に山の帯（カードの幅に比例する高さ、`cqw`）を持ち、山は文字の上に重ねない。チームごとに置いた順に積み、1枚のチップを額面の枚数の絵（`SHOWN`）で見せる。チームの持ち分（列の数 × 段の数）を超えたら、古い小さいチップから両替して大きい額面（1000、5000）にする（返事待ちのチップは両替しない）。列はカードの左下の角から右へ散らし、1〜3チームではチップをカードの幅の 1/3 ほどの大きさにする。4列からは奥と手前に互い違いに置き、奥の列から描く（手前の列が奥の列に重なる）。チームの賭けが 1000、2000、5000 を超えるたびに、足もとに寝たチップと金貨を2つずつ散らす（額には数えない）。カードの下の真ん中に、置かれた額の合計を金貨の印と数字で出し、いちばん多く賭けたチームの色でカードを光らせる（並んだら金。合計といちばん多いチームも `layoutPile` が返し、カードは置き方を1回だけ計算する）。山の子は床の真ん中に置いて `translate` でずらし、両替や列が増えたときは `translate` だけを動かす（着くときの弾みは `transform`）。チップ1枚は1つの要素で、チームの色の地（`background-color`）に陰と白い帯を描いた絵を重ね、角の丸めで形に切る（重ねる層も乗算もない。16,000 を8チームが置いたカードで、山の要素は 170）。盤面の足もとには自チームの色のチップと金貨の山を敷く（`hoards.ts` の `FOOT_HOARD`）。
- **結果発表のコイン（`effects/hit.ts`、PixiJS）:** 当たったカードからコインを噴き上げ、落ちて画面の下に積もり（寝た金貨は厚みの見える斜めの絵に替える）、上の帯の自チームの札へ流れ込む。札の残高は、コインが着くたびに開示の前の額から数え上がる。数は演出の段階（`atoms.myWin` の tier。small 24、medium 60、large 130、jackpot 180 枚）で決め、額には比例させない。外れたチームの端末には降らせない。噴き上げは結果の見出しより下で止め、見出しを長く隠さない。
- **最終結果（`effects/winner.ts`、PixiJS と CSS）:** 最終結果に進んだのを受けたときに1回だけ流す（`atoms.finale`）。王冠が落ちて月桂冠が開く（CSS）のに合わせて、優勝チームのメンバーには光とコインと紙吹雪、ほかのメンバーには少しの紙吹雪を降らせる。音はファンファーレ。
- **進み方（`effects/runner.ts`）:** PixiJS の演出は下の4つの状態だけで動かす。どこかをタップしたら早送り（仕上げ）、もう一度で終わり。画面を隠したら、止まっていた分をまとめて動かさずに終わりの形にする。読み込めない、WebGL がない、再生中に描けなくなった（`webglcontextlost`）、どこかで投げたときは、演出なしで終わりの形にする。どの終わり方でも、片付けと終わりの形（上の帯の残高をサーバーの値に戻す）は1回だけ。canvas は絵をすべて読み込んでから作り（読めなければ canvas も WebGL の context も作らない）、自前の requestAnimationFrame で回し（`effects/stage.ts`）、20コマの平均が 24ms を超えたら、まだ出していない粒を半分にする。
- **音（`effects/sound.ts`）:** チップ、コイン、結果のジングル、最終結果のファンファーレを Web Audio でその場で作る。
- **経路の切り替え（`router.tsx`）:** TanStack Router の `defaultViewTransition` に種類を返す関数を渡す。トップへ戻るのは `back`、ルームへ入るのは `enter-room`、ほかは `forward`。同じ経路の読み込み直し（`router.invalidate()`）と、動きを減らす設定のときは切り替えない。
- **ルームの中の切り替え（`transition.ts`）:** 届いた局面が前と違うときだけ、`startTransition` の中で `addTransitionType` で種類（`stage-forward`、`stage-back`、`reveal`、`final`）を付けて store に入れる。画面の側は React の `<ViewTransition>` で動く範囲と名前（上の帯 `topbar`、自チームの札 `my-badge`、曲名 `song-title`、盤面 `board`、画面全体）を決め、動き方は CSS の `:active-view-transition-type()` で決める。賭けと残高だけが変わったとき、つないだ直後、画面を隠しているときは切り替えにしない。切り替えのあいだも画面はタップを受け（`::view-transition` に `pointer-events: none`）、急ぎの更新は待たせない。
- **待っている表示:** ルームを作る、参加する、部屋番号で参加する、もう一度試すは、`useTransition` の `isPending` でボタンを「待っている」にする。司会者の操作のボタンも、返事を待っているあいだ（`atoms.adminBusy`）は `isPending` にする。
- **押した操作でフォーカスを失わない:** 押したボタンや選んだ項目を、その操作の結果で無効（`isDisabled`）にすると、フォーカスが `<body>` に落ちる。無効にするのはつながっていないときだけにする。返事待ちのあいだに選んだ設定と歌手は `atoms.requestAdmin` が捨て、押せなくなったボタン（上限に達したチームを追加、外すチップのない取り消し）は `aria-disabled` で知らせて、押しても何もしない。
- **動かない飾り（12/5、参考デザインに寄せた見た目）:** 結果の画面とトップに金貨の柱と崩れた山を敷く（`CoinHoard.tsx`、置き方は `client/coin-layout.ts` の純粋な関数で、文字列から揺らぎを決める）。ラウンド結果は自チームの当たりの段階（none 1 〜 jackpot 5）、最終結果は自チームの順位で山の大きさを変える。トップ、盤面の足もと、ロビーのチームの札の角は決まった形（`Dressing.tsx` の `TOP_HOARD`、`EDGE_HOARD`、`FOOT_HOARD`、`LOBBY_HOARD`。最初に読む JS を増やさないため、置き方の計算は使わない）。並べるのはどれも `Dressing.tsx` の `Hoard` で、`CoinHoard` は置き方を計算して `Hoard` に渡すだけ。どれも中身の後ろに敷き（読み上げない、タップを通す）、はみ出した分は画面の端で切る。トップと最終結果の上の角に幕、トップにシャンデリア、最終結果に光の筋、金の縁と見出しと優勝のまわりに光の粒（CSS、動くのは大きさと濃さだけ）。毎コマの仕事はない。飾りで `/` の最初の JS は gzip で 138.3KB（足す前は 137.9KB、増えたのは幕と光の粒とトップの山の要素）、絵は合わせて 42KB 増えた。
- **参考デザインに寄せた札（12/5、2回目）:** トップは題字を金の文字の札にし（王冠、月桂冠、マイク `mic.webp` は絵、文字は HTML）、ルームを作るは赤、部屋番号で入るは青の照りのある札にする。上の帯は舞台の金の弧と電球、左右の端の紫と青の電飾の粒（CSS、動かない）。残高の札は4チームまで大きく（名前の下に枚数）、3チームまでは月桂樹の小枝を添え、5チームからは小さな札を折り返して並べる。大きな札と結果の札の数字は、札の幅（container）と文字数から大きさを決め、7桁でも 360px の4チームで札に収まる。ラウンド結果は赤いリボンの見出し、的中ワードの象牙の札、チームごとの増減と残高の札（2〜4枚で折り返す）。最終結果は金の「優勝」の文字、王冠、チームの色の楕円の札（月桂冠とリボン）、賞は象牙の札。ロビーはチームを1段1枚の札（5チームから2列）にしてメンバーを象牙の小札で並べ、右下の角にチームの色のチップと金貨の小さな山を敷く。設定は象牙の札3枚。設定の選ぶところは象牙の札で、選んだ札は金に小枝を添える。
- **チームの色（12/5）:** 1 赤、2 青、3 紫（参考デザインの TEAM A / B / C）、4 橙、5 白、6 黄、7 桃、8 黒。カードの山のチップは地がチームの色、白い帯と白いスペード、内側の輪が額面の色（10 黒、50 赤、100 青、500 紫）、1000 と 5000 は金の地にチームの色の帯。トレイのチップは額面の色（10 黒、50 赤、100 青、500 紫）で、額は HTML の白い文字。順位表、上の帯、ロビーのチームはチームの色の札（金の縁、文字は `--team-ink`）。
- **動きを減らす設定（`prefers-reduced-motion`）:** 飛ぶ、粒、画面の切り替え、王冠と月桂冠、光の粒のまたたき、外れたカードの山が消える動き、大穴の光、押したときの動きをやめ、すぐに終わりの形にする（消える演出は消えた形）。音は鳴らす。
- **重さ:** 目標と測り方は `docs/performance.md`。

```mermaid
stateDiagram-v2
  [*] --> loading
  loading --> playing: 用意が済んだ
  loading --> done: 早送り、片付け、読み込めない
  playing --> finishing: 早送り
  playing --> done: 終わった、片付け、描けなくなった
  finishing --> done: 仕上げが終わった、もう一度の早送り、片付け
  done --> [*]
```

## 3. 端末の状態管理（Jotai を入れる、12/4）

Jotai を入れる。jotai-eager は入れない。

**入れる理由:** 端末が持つ値は「サーバーの局面」だけではなくなった。他チームの賭けをずっと見せ、タップしたチップをサーバーの返事より先に飛ばし、時計のずれを直し、司会者モードをオンオフする。これらから「このカードに積むチップ」「いま使える残高」「順位」「出す画面」を作る式が多く、1つの入れ物（`useSyncExternalStore`）で書くと、カード1枚が変わるたびに全部を描き直すか、自前で絞り込みを書くことになる。Jotai なら、値ごとの atom と、そこから作る atom を並べるだけで、変わったところだけが描き直される。増えるのは約4KB。

**jotai-eager を入れない理由:** jotai-eager は非同期の atom を同期のように扱うための道具。この作りでは、サーバーから届いたものはすべて同期の値として store に入れるので、非同期の atom がない。

atom はすべて `src/client/atoms.ts` の1つのファイルに置き、ほかのファイルには作らない。使う側は `import * as atoms from "…/client/atoms"` で読み込み、`atoms.snapshot` や `atoms.cardStack(wordId)` のように書く。名前に `Atom` は付けない。

| atom | 種類 | 中身 |
| --- | --- | --- |
| `atoms.data` | 元の値 | ルームが使うデータセット（つないだときに `room.data` で届く。答えは抜いてある） |
| `atoms.snapshot` | 元の値 | サーバーが送った局面（`room.snapshot` の `view`。局面、版番号、チームと残高、メンバー、全チームの賭け、締切時刻、開示した曲の正解ワード、デモ） |
| `atoms.myId` | 元の値 | この端末のメンバーの ID（参加証から） |
| `atoms.clockOffset` | 元の値 | サーバーの時計とのずれ（`serverNow` から測る） |
| `atoms.connection` | 元の値 | つながりの状態（6.3） |
| `atoms.selectedChip` | 元の値 | 選んでいるチップの額 |
| `atoms.pendingOps` | 元の値 | 送ったがまだ返事が来ていない操作（楽観表示） |
| `atoms.hostMode` | 元の値 | 司会者モードのオンオフ（この端末だけ、6.5） |
| `atoms.adminRequest` | 元の値 | 司会者の操作の流れ（6.5）。`idle`、確認ダイアログで聞いている `confirming`、送って返事（`admin.accepted` か `admin.rejected`）を待っている `sending` のどれか。後の2つは操作を持つ |
| `atoms.notice`、`atoms.rejection` | 元の値 | 画面の上に短く出す知らせと、却下されたチップを置こうとしたカード（揺らす） |
| `atoms.returned` | 元の値 | 却下されたか、つなぎ直したときに届いていなかった自分のチップの列。トレイが1回ずつカードから手元へ飛ばして戻し、列を空にする。局面が変わったら空にし、つなぎ直しでは同じ曲の同じ盤面のときだけ足す |
| `atoms.finale` | 元の値 | 最終結果の演出を出すか。最終結果に進んだのを受けたときに立て、最終結果の画面を離れたら下ろす（読み込み直しでは出さない） |
| `atoms.outbox` | 元の値 | サーバーへの送り口（つないだときに差し替える） |
| `atoms.phase`、`atoms.version`、`atoms.deadline` など | 作る値（`selectAtom`） | 局面の1項目。賭けだけが変わったときは描き直さない |
| `atoms.table`、`atoms.board` | 作る値 | いま賭ける曲と盤面のワード（デモ中は練習の盤面） |
| `atoms.bets`、`atoms.result` | 作る値 | いまの曲の賭け、開示の結果（賭けと、局面に載った正解ワードから端末で計算する。デモ中は練習の曲から） |
| `atoms.cardStack(wordId)` | 作る値（`atomFamily`） | そのカードに積むチップ。全チームの確定分と自分の返事待ちの分を合わせる |
| `atoms.spendable` | 作る値 | 自チームの残高から、返事待ちの分を引いた額 |
| `atoms.live` | 作る値 | つながっていて操作を送れるか（`atoms.connection` が live）。押せるボタンはここから決める |
| `atoms.canBet` | 作る値 | チップを置けるか（live で、受付中で、メンバーである） |
| `atoms.confirm`、`atoms.adminBusy` | 作る値 | `atoms.adminRequest` から出す、確認ダイアログで聞いている操作と、返事を待っているか |
| `atoms.fanfare` | 作る値 | 開示の演出を出すか。結果発表で、デモを開いておらず、開示まで済んだ曲の数が、その曲の開示を初めて受けたときに覚えた数（atoms.ts の中の `fanfareRound`）と同じとき |
| `atoms.lastChip` | 作る値 | 取り消しで外すチップ。賭けの中から、この端末が最後に置いた1枚を探す |
| `atoms.ranking` | 作る値 | 全チームの順位 |
| `atoms.myWin` | 作る値 | 開示した曲で自チームが増やしたコイン、開示で残高に足された額（上の帯の残高をここから数え上げる）、演出の段階 |
| `atoms.screen` | 作る値 | 出す画面（6.6 の表） |
| `atoms.receive`、`atoms.placeBet`、`atoms.undoLast`、`atoms.updateMember`、`atoms.requestAdmin`、`atoms.admin`、`atoms.cancelAdmin` | 操作（書き込みだけの atom） | 届いたメッセージを入れる。画面からの操作を送る |

- **正はサーバー:** 端末は賭けの成否を決めない。`atoms.pendingOps` は見せ方のためだけにあり、`bet.applied` か `bet.rejected` が来たら消す。
- **変わったところだけ描き直す:** スナップショットは毎回まるごと入れ替わるので、画面ごとの値は `selectAtom` で必要な項目だけを選び、中身が同じなら前と同じ値を返す。`atoms.cardStack` は、積むチップの操作番号と返事待ちの印が前と同じなら描き直さない。
- **store はルームごと:** ルームに入るたびに `src/client/session.ts` の `openRoom` が `createStore()` で作り、WebSocket で届いたものを `store.set(atoms.receive, …)` で入れる。ルームを出たら捨てる。

## 4. 賭けの同期

全員が自分のスマホで同じ盤面を開き、タップでチップを置く。自分のチームの分も、ほかのチームの分も、置かれたらすぐ全員の画面に積み上がる（要件定義書の F6、F21）。

1. **賭けの正はサーバーに1つ:** 全チームの賭けはルームの Durable Object（`RoomCore` の賭けの台帳）だけが持ち、WebSocket で全員に配る。締め切りの時点でここにある賭けを、各チームの賭けとして確定する。
2. **送るのは「どのワードにいくら」だけ:** タップ1回で `bet.place` を1通送る。中身は操作番号（端末で作る UUID）、ワードのID、チップの額。取り消しは `bet.undo`（操作番号と、外すチップの操作番号）。指の動きは送らないので、弱い Wi-Fi でも詰まらない。
3. **1通ずつ処理する:** Durable Object は届いたメッセージを1通ずつ処理するので、同じチームの2人が同時にタップしても順番が決まる。残高を超えたら、後から届いた方を却下する。チップを奪い合わないので、操作権は要らない。
4. **結果の配り方:** 受け付けたら `bet.applied` を全員へ、却下したら `bet.rejected` を送った端末だけへ返す。もう置かれているチップと同じ操作番号の `bet.place` が届いたら、置き直さず、同じ `bet.applied` を送った端末にだけ返す（つなぎ直しの送り直し対策）。
5. **楽観表示:** タップしたチップは返事を待たずにカードへ飛ばして見せ、`atoms.pendingOps` に入れる。却下されたら手元へ戻し、カードを揺らして、理由を画面の上に短く出す。切れている間はチップを置けない。
6. **取り消し:** その端末が最後に置いたチップを1枚ずつ外す（要件定義書の F22、案）。サーバーは外すチップの操作番号を受け、置いたメンバー本人のものだけを外す（ほかの人のものは `notYours` で却下）。締め切り後は押せない。
7. **締め切り:** BETスタートを受けた時刻に制限時間を足した時刻が締切時刻。サーバーは締切時刻から3秒の猶予まで受け付ける。猶予は画面に出さず、端末の残り時間は締切時刻で0になり、そこからタップを受け付けない。受け付けるかどうかは、サーバーに届いた時刻だけで決める。
8. **時計のずれ:** サーバーは `room.snapshot` に `serverNow` を入れる。端末はずれを `atoms.clockOffset` に持ち、残り時間をそれで直す。
9. **つなぎ直し:** 切れて戻ったら `room.snapshot` を受け取り、返事待ちの操作を消す。届いていた操作はスナップショットの賭けに入っているので積まれたまま見え、届いていなかった操作のチップは手元へ戻る。スリープから戻ったスマホは、切れたことに気づかないまま「つながっている」と見せることがあるので、5秒より長く裏に回っていたときと、ネットワークが戻ったときは、自分からつなぎ直す。画面が出たまま通信だけが切れても知らせは来ないので、画面を見ているあいだは15秒ごとに `ping` を送り、`ping` か操作の返事を待っているのに4秒何も届かなければ、つなぎ直す（6.3）。

**通信量:** 5チーム×4人が20秒で1人10回タップしても、1曲でサーバーが受け取るメッセージは約200通。無料枠では受信20通を1リクエストと数えるので約10リクエストで、1日10万の枠に十分収まる。

**保存の量:** 受け付けたチップ1枚ごとにルームを1行書くので、この例では1曲で約200行になる。Durable Objects の書き込みの無料枠はアカウント全体で1日10万行なので、10曲のゲームで約2,100行、1日に約45ゲームが目安（数え方は `docs/cloudflare.md` の「保存の書き込み」）。却下や重複のように何も変わらない操作は書かない（7章）。

## 5. シーケンス図

登場するのは、スマホ（React と Jotai）、PartySocket、Worker（`routeParty` と TanStack Start のサーバー関数）、ルームの Durable Object（中の RoomCore）、Workers KV。Worker が Durable Object へ渡すところは省き、必要なときだけ書く。サーバーから端末へは、つないだときのデータセット（`room.data`）、賭けの結果（`bet.applied`、`bet.rejected`）と司会者への返事（`admin.accepted`、`admin.rejected`）のほかは、すべて `room.snapshot` で届く（8章）。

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
  W->>R: create（乱数で引いた部屋番号でルームを作る。lobby）
  W-->>A: 4桁の部屋番号
  B->>W: peekRoom（POST。部屋番号）
  W-->>B: 局面とチームごとの人数
  B->>W: joinRoom（POST。部屋番号、ニックネーム、チーム）
  W->>R: join
  alt 待ち受け中（ロビーのデモ中も）
    R-->>A: room.snapshot（つないでいる全員へ）
    R-->>W: 参加証（同じチームに同じ名前があれば番号を付ける）
    W-->>B: 参加証（localStorage に保存）
    B->>R: WebSocket /parties/room/{code}（クエリに memberId と token。Origin、部屋番号、連打を確かめてからつなぐ）
    R->>R: onConnect で参加証を確かめる（合わなければ 4001 で閉じる）
    R-->>B: room.data（ルームのデータセット。答えは抜く）
    R-->>B: room.snapshot（局面、版番号、serverNow）
  else ゲームが始まっている
    R-->>W: 参加不可（started）
    W-->>B: 「ゲームが始まっているので参加できません」
  end
```

### 5.2 司会者モードで進める（曲名の表示と BETスタート）

```mermaid
sequenceDiagram
  autonumber
  actor H as 司会者モードの端末
  actor P as ほかの端末
  participant R as Room DO（RoomCore）
  H->>R: admin（expectedVersion = 12、showTitle）
  alt 版番号が合う
    R->>R: titleShown へ、版番号 13
    R-->>H: room.snapshot（歌手、曲、版番号 13）
    R-->>P: room.snapshot（同じもの）
    R-->>H: admin.accepted（次の操作を送れる）
  else 版番号が古い（ほかの司会者が先に押した）
    R-->>H: admin.rejected（いまの版番号）
  end
  H->>R: admin（expectedVersion = 13、betStart）
  R->>R: betting へ。締切時刻 = 受けた時刻 + 制限時間
  R->>R: 保存し、アラームを締切時刻 + 3秒に
  R-->>H: room.snapshot（締切時刻、serverNow）
  R-->>P: room.snapshot（同じもの）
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
  T->>R: bet.place（opId、wordId、amount）
  R->>R: 締切時刻 + 3秒を過ぎていれば先に締める
  R->>R: opId の重複、局面、盤面のワード、残高を確かめる
  alt 受け付けた
    R->>R: 保存する
    R-->>T: bet.applied（置いたチップ、チームの新しい残高）
    R-->>O: bet.applied（同じもの）
    T->>J: pending を外し、確定したチップとして積む
    O->>O: 他チームのカードにも積み上がる
  else 同じ opId のチップがもう置かれている
    R-->>T: bet.applied（前と同じもの。送った端末にだけ）
  else 却下（残高不足、締め切り後、局面違い）
    R-->>T: bet.rejected（opId、理由。保存しない）
    T->>J: pending を外し、チップを手元へ戻す
  else 保存できなかった（書き込みの無料枠を使い切ったなど）
    R->>R: 保存してある状態に戻す
    R-->>T: bet.rejected（opId、invalid）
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
  T->>T: lastChip（この端末が最後に置いたチップ）を「取り消し中」に
  T->>R: bet.undo（opId、target = 外すチップの opId）
  alt 締め切り前で、その端末のチップ
    R-->>T: bet.applied（外した、残高を戻した）
    R-->>O: bet.applied（同じもの）
  else 締め切り後か、もう外れているか、ほかの人のチップ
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
  alt 締切時刻 + 3秒のあとに誰かのメッセージが届いた
    R->>R: 処理する前にいまの時刻で deadline を通し、locked へ
  else 誰も送らない
    A->>R: 締切時刻 + 3秒に起こす（onAlarm）
    R->>R: 休止していたら保存した状態から戻し、deadline を通して locked へ
  end
  R->>R: 保存し、アラームを消す
  R-->>E: room.snapshot（locked、確定した全チームの賭け）
```

### 5.6 答えの開示

```mermaid
sequenceDiagram
  autonumber
  actor H as 司会者モードの端末
  participant R as Room DO（RoomCore）
  actor E as 全端末
  H->>H: 確認ダイアログ「答えを開示しますか？」
  H->>R: admin（expectedVersion、reveal）
  R->>R: 開示の前の残高と記録を取り消し用に残す
  R->>R: 払い戻しを計算し、残高に足す
  R-->>E: room.snapshot（revealed、正解ワードの ID、払い戻しを足した残高）
  E->>E: 賭けと正解ワードから結果を出す（settleRound）
  E->>E: 局面の切り替え（reveal）で盤面が結果に変わる
  E->>E: 当たったチームの端末は PixiJS を読み込み、コインを噴き上げて上の帯の残高へ流し、効果音
```

### 5.7 つなぎ直す

```mermaid
sequenceDiagram
  autonumber
  actor T as 端末
  participant S as PartySocket
  participant R as Room DO（RoomCore）
  alt 切れた
    S-->>T: close（connection を reconnecting に、チップを押せなくする）
    S->>R: 自動でつなぎ直す（同じクエリの参加証）
  else スリープから戻った（5秒より長く裏にいた）か、ネットワークが戻った
    T->>T: connection を reconnecting に、チップを押せなくする
    T->>S: reconnect（切れたことに気づいていなくても）
    S->>R: つなぎ直す（同じクエリの参加証）
  end
  R->>R: onConnect で参加証を確かめる
  R-->>T: room.data（ルームのデータセット。答えは抜く）
  R-->>T: room.snapshot（いまの局面、版番号、serverNow）
  T->>T: pendingOps を消す
  T->>T: 届いていた操作はスナップショットの賭けに入っている。届いていない操作のチップは手元へ
  T->>T: connection を live に
```

### 5.8 司会者2人が同じ操作を押す

```mermaid
sequenceDiagram
  autonumber
  actor H1 as 司会者モード 1
  actor H2 as 司会者モード 2
  participant R as Room DO（RoomCore）
  H1->>R: admin（expectedVersion = 20、nextSong）
  H2->>R: admin（expectedVersion = 20、nextSong）
  R->>R: 先に届いた方で次の曲へ、版番号 21
  R-->>H1: room.snapshot（版番号 21）
  R-->>H2: room.snapshot（版番号 21）
  R-->>H1: admin.accepted
  R-->>H2: admin.rejected（版番号が古い）
  H2->>H2: 何もしない（画面はすでに次の曲）
```

### 5.9 データセットを上げてビルドする

```mermaid
sequenceDiagram
  autonumber
  actor M as データを用意する人
  participant L as 手元の PC
  participant B as Workers KV
  participant G as GitHub（main）
  participant C as Workers Builds
  participant W as Worker
  M->>L: vp run check-data datasets/{artistId}.json
  L->>L: Valibot で形を、続けて ID の参照とオッズを検査
  M->>B: cf kv keys put（datasets/{artistId}.json）
  Note over B: ほかの場所から見えるまで 60 秒ほどかかることがあるので、少し待ってからビルドする
  M->>G: main にマージ（データだけを変えたときは Workers Build を再実行）
  G->>C: ビルドを始める
  C->>B: vp run pull-data（cf kv keys list と get。本物を上げたらビルドのコマンドに足す）
  C->>C: vp run build（virtual:datasets が同じ検査をして Worker に埋め込む。事前生成）
  C->>W: cf deploy --prebuilt（ゲームの最中には出さない）
  Note over W: 動いているルームは作ったときのデータのまま。新しいデータはこのあと作ったルームから
```

## 6. 実装の状態遷移図

要件定義書の状態遷移図は「ユーザーに見える動き」を描く。ここでは、それをコードにするときの形を描く。サーバーの機械（6.1、6.2）と、端末の Jotai の atom が持つ状態（6.3 から 6.5）と、局面から画面を決める表（6.6）。

### 6.1 ルームの機械（`src/server/room-machine.ts`、RoomCore が動かす XState v6）

```mermaid
stateDiagram-v2
  [*] --> lobby
  lobby --> waiting: startGame（1人以上）
  waiting --> titleShown: showTitle
  waiting --> waiting: changeArtist
  waiting --> finished: end
  titleShown --> waiting: undo
  titleShown --> betting: betStart
  betting --> locked: deadline（締切時刻 + 3秒を過ぎた）
  betting --> titleShown: abort（賭けを戻す）
  locked --> revealed: reveal
  locked --> titleShown: abort（賭けを戻す）
  revealed --> locked: undo（払い戻しを戻す）
  revealed --> titleShown: nextSong（曲数に達していない）
  revealed --> waiting: changeArtist
  revealed --> finished: final（曲数を終えた）
  revealed --> finished: end
  finished --> waiting: undo
  finished --> lobby: playAgain
  finished --> closed: close
  closed --> [*]
```

- **イベントの名前:** 司会者の操作は、`admin` のメッセージの `action.kind`（`showTitle` など）をそのままイベントの `type` にする。
- **状態が変わらないイベント:** `join`、`member.update`、`updateSettings`、`addTeam`（lobby だけ）と、`bet.place`、`bet.undo`（betting だけ）は、同じ状態のまま context を変える遷移として書く。受け付けない局面では機械が何も変えないので、RoomCore はそれを見て断る。
- **賭けを断る理由:** betting の `bet.place`、`bet.undo` は、盤面にないワードや知らないチップ（`invalid`）、残高が足りない（`insufficient`）、ほかの人のチップ（`notYours`）を `reject([...])` で断る。理由は `schemas.rejections` に宣言し（`room-ledger.ts` の `betRejections`、デモの機械と共通）、context には残さない。RoomCore は遷移の前に `snapshot.check(event)` で理由を読み、`bet.rejected` で返す。どの遷移も受け付けない（受付中でない）ときは `closed`。端末への形は変えていない。
- **局面ごとの値（typestate）:** `songId` は titleShown から revealed まで、`deadline` は betting だけ、`beforeReveal` は revealed だけにある。`setup({ states })` の局面ごとの `schemas.context` で絞り、その局面に入る遷移が値を渡さないと型で落ちる。RoomCore は `matches("betting")` などで絞ってから読み、`!` を付けない。
- **版番号:** 版番号は RoomCore が持つ（`RoomView.version`）。司会者の操作で局面か歌手が変わるたびに1つ上げる。設定の変更、チームの追加、デモの操作では上がらない。`admin` のメッセージは `expectedVersion` を持ち、いまの版番号と違えば何もせず `admin.rejected`（`stale`）を返す。
- **締め切り:** 機械は自分で時計を読まず、`betStart` と `deadline` のイベントで時刻を受け取る。RoomCore は、どのメッセージを処理する前にもいまの時刻で `deadline` を通し、締切時刻 + 3秒を過ぎていれば locked へ移す。休止に備え、Durable Object のアラームを締切時刻 + 3秒に入れ、鳴ったら同じく `deadline` を通す。どちらが先でも、2回目は locked では無視される。
- **取り消し:** `undo` の行き先は、いまの状態ごとに1つに決まっている（titleShown なら waiting、revealed なら locked、finished なら waiting）。曲名表示の取り消しのため、曲名を出す前の残高を `beforeTitle` に、開示の取り消しのため、開示の前の残高と記録を `beforeReveal` に残す。
- **デモの入口:** lobby、waiting、revealed（`demoAllowed` の印が付いた局面）で `demoStart` を受けると、RoomCore がルームの機械とは別にデモの機械（6.2）を起こす。ルームの機械の状態も取り消しの履歴も変えない。

### 6.2 デモの機械（`src/server/demo-machine.ts`）

```mermaid
stateDiagram-v2
  [*] --> practicing: demoStart（RoomCore が起こす）
  practicing --> practicing: bet.place / bet.undo（練習用のコイン）
  practicing --> practiceRevealed: demoReveal
  practiceRevealed --> practicing: demoRetry（コインを配り直す）
  practicing --> practicing: addTeam（ロビーのデモ中。足したチームにも練習用のコイン）
  practiceRevealed --> practiceRevealed: addTeam（同じ）
  practicing --> [*]: demoEnd（RoomCore が捨てる）
  practiceRevealed --> [*]: demoEnd（RoomCore が捨てる）
```

- デモの機械は別に持ち、練習用のコインと賭けは自分の context（本番と同じ賭けの台帳 `src/server/room-ledger.ts` の形）にだけ持つ。賭けを断る理由も本番と同じ `reject([...])` で返す。時間制限はない。終わったら捨てる。版番号は上げない。
- デモ中は、司会者の操作のうちデモの操作以外を却下する（要件定義書の例外41、47）。ただし次の3つは本番の機械に通し、受け付けるかは本番の局面で決める。
  - ロビーで開いたデモからの開始（`startGame`）。デモを閉じてから進める。
  - 開示から入ったデモの中での開示の取り消し（`undo`、例外45）。デモは開いたまま、下の局面だけ locked に戻る。版番号はいつもどおり上がり、デモを終えると locked に戻る。locked の下では、デモを終えるまで本番は進めない。
  - ロビーのデモ中のチームの追加（`addTeam`、決定18）。足したチームにも練習用のコインを配り、移ったメンバーも練習できる。
- ロビーからのデモ中も参加（`join`）を受け付ける。

### 6.3 つながり（`atoms.connection`）

```mermaid
stateDiagram-v2
  [*] --> connecting: 参加証がある（参加して受け取ったか、localStorage にある）
  connecting --> syncing: open
  syncing --> live: room.snapshot を受け取った
  live --> reconnecting: close
  syncing --> reconnecting: close（局面を受け取ったことがある）
  live --> reconnecting: スリープから戻った、ネットワークが戻った、返事が来ない（自分でつなぎ直す）
  reconnecting --> syncing: open（PartySocket が自動で）
  syncing --> refused: close 4001（参加証が合わない）
  live --> refused: close 4001（同じ部屋番号でルームが作り直された）
  refused --> [*]
```

- 参加証がない端末は、ルームの画面の代わりに参加の画面（`JoinForm`）を出す。参加を断られたとき（ゲームが始まっている）もそこで知らせる。`atoms.connection` は参加証を持ってルームにつないだあとの状態だけを持つ。
- refused になったら参加証を消し、PartySocket もつなぎ直さず、参加の画面に戻す。
- チップを押せるのは live のときだけ。reconnecting では画面の上に「つなぎ直しています」と出す。
- live でないときに受け取ったスナップショットで、`atoms.pendingOps` を空にする（4章の9）。
- 5秒より長く裏に回っていた端末が戻ったとき（`visibilitychange`）と、ネットワークが戻ったとき（`online`）は、refused でなければ reconnecting にして `socket.reconnect()` を呼ぶ。届いたスナップショットで返事待ちの操作と `atoms.adminBusy` が戻る。
- 画面が出たまま通信だけが切れると close が来ない。画面を見ているあいだはつながっていれば15秒ごとに文字列の `ping` を送り、`ping`、返事待ちの操作、`atoms.adminBusy` のどれかがあるのに4秒何も届かなければ、同じようにつなぎ直す。時計は1つで、サーバーから何か届くたびに掛け直す。ルームは `pong` を休止から起きずに返す（8章）。
- 最初の局面を受け取る前は自分からつなぎ直さない（つなぎ直しも失敗に数え、3回で unreachable になってしまうため）。最初の接続は PartySocket に任せる。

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
  placed --> settled: 締め切りの room.snapshot（locked）
  returned --> [*]
  removed --> [*]
  settled --> [*]
```

### 6.5 司会者モード（`atoms.hostMode`、この端末だけ）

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
    sending --> ready: admin.accepted か admin.rejected、つなぎ直して最初の room.snapshot
  }
```

- オンオフは端末の中だけで、サーバーには伝えない。サーバーは `admin` のメッセージを参加証を持つ誰からでも受け付け、版番号で二重を防ぐ。
- ready、confirming、sending は1つの atom（`atoms.adminRequest` の `idle`、`confirming`、`sending`）に持ち、確認ダイアログ（`atoms.confirm`）、返事待ち（`atoms.adminBusy`）、送れるか（`atoms.admin` の中で、live で、前の操作の返事を待っていないかを見る）はそこから出す。局面が進んだ（版番号が変わった）ら confirming は閉じる。
- sending のあいだ（`atoms.adminBusy`）は司会者の操作を送れなくする（`atoms.admin` と `atoms.requestAdmin` が何もしない）。ほかの人の参加などで届いた `room.snapshot` は返事ではないので、sending のまま。つなぎ直したときは返事が失われているので、最初の `room.snapshot` で ready に戻る。`admin.rejected` なら「ほかの人が先に進めました」（版番号が古い）か「いまはその操作ができません」と短く出す。本人あての返事は同じ参加証のすべての接続に届くので、sending でない端末（同じ参加証のほかのタブ）は知らせを出さない。賭けの `bet.rejected` も、返事待ちにその操作がない端末では出さない。
- オフにしても賭けやチップの状態には触れない。

### 6.6 局面から画面を決める（`atoms.screen`）

| ルームの局面 | つながり | 出す画面 | 重ねるもの |
| --- | --- | --- | --- |
| （参加証なし） | （つないでいない） | S1 トップ、ルームを作る人は S2 設定、部屋番号から来た人は参加の画面 | なし |
| （参加不可） | （つないでいない）か refused | 参加の画面に「ゲームが始まっているので参加できません」（閉じたルームは「ルームが見つかりません」） | なし |
| lobby | live | S3 ロビー | 司会者モードなら S5（設定、デモ、ゲームを開始） |
| waiting | live | S4 盤面（曲を待つ表示） | S5（歌手を変える、曲名を表示、デモ、終了） |
| titleShown | live | S4 盤面（曲名、チップは押せない） | S5（BETスタート、取り消し） |
| betting | live | S4 盤面（残り時間、チップを押せる） | S5（中断） |
| locked | live | S4 盤面（BET受付終了） | S5（答えを開示、中断） |
| revealed | live | S6 ラウンド結果 | S5（次の曲へ、最終結果へ、取り消し、歌手を変える、デモ） |
| finished、closed | live | S7 最終結果 | S5（取り消し、もう一度遊ぶ、閉じる） |
| デモ中 | live | S4 盤面に「練習」 | S5（デモの開示、やり直す、デモ終了。下がロビーならチームを追加、開示なら開示の取り消し） |
| どれでも | reconnecting | 直前の画面のまま | 上に「つなぎ直しています」、チップは押せない |

## 7. XState v6 で書くときの方針

- **RoomCore に閉じ込める:** ルームの機械（`room-machine.ts`）、デモの機械（`demo-machine.ts`）、賭けの台帳（`room-ledger.ts`）を `RoomCore`（`room-core.ts`）が持つ。actor は作らず、`transition` で次の状態を求める純粋な作りにする。Durable Object（`room.server.ts`）はメッセージを受けて `core.handle()` を呼び、返ってきたメッセージを配り、保存するだけにする。時計と ID の作り方は注入し、テストでは偽の時計を渡す。
- **遷移の書き方:** 条件のない遷移は `{ target, context: ({ context }) => ({ … }) }` と書き、条件で分かれる遷移だけを、`undefined`（受け付けない）か `{ target, context }` を返す1つの関数で書く。v6 では `assign` や文字列の遷移先がないので、v5 の例はそのまま使えない。いくつかの遷移で同じ動きをするときも、手伝いの関数は context に入れる値だけを返し、イベントの名前と `target` は機械の中に書く。配信は機械の中では出さず、RoomCore が遷移のあとの状態から作って返す（全員への `room.snapshot`、賭けの結果、司会者への却下）。
- **図に描けない遷移:** 実行時の `toDirectedGraph` は関数の中を見ないので、関数の遷移があるかぎり `analysis.transitionTargetsComplete` は false になる。いま残っている関数の遷移は、どれも条件で分かれるもの（ルームの機械で12、デモの機械で2）。
- **断る理由は rejections:** 理由を付けて断るときは `reject([...])` を返し、理由を context に残さない（6.1）。
- **行き先は書いたとおりに:** 分かれる遷移は `if` で分け、分かれた先ごとに違う状態へ移す。テストで、どの分かれ道を通ったかが状態で見分けられるようにするため（9章）。
- **形は1か所:** メッセージ、参加証、設定、データセットの形は Valibot で1か所に定義し（`src/shared/protocol.ts`、`rules.ts`、`dataset.ts`）、ルームが受けるメッセージの検査、サーバー関数の引数、データセットの検査で同じものを使う。機械のイベントの型は XState の `types` で書く。
- **休止から戻る:** 局面が変わった操作のたびに `{ saved, touchedAt }` を Durable Object の SQLite の KV（キー `room`）に書き、起きたら戻す。`saved` の機械の部分は `machine.getPersistedSnapshot(snapshot)` で作り、`restoreActor(machine, persisted).getSnapshot()` で戻す（actor は動かさず、スナップショットだけを取り出す）。機械には `version` を付け（いまは `"1"`）、保存の `machine.version` が違うか、戻した状態が `active` でなければ戻さずに捨てる（`RoomCore.restore` が null を返し、DO は「room discarded」と記録して、ルームはなかったことになる）。ルームは長く残らないので移し替え（`migrate`）はしない。保存する形を変えたら版を上げる。締切時刻も保存し、アラームで起こす。作ったときのデータセットとその版は、作るときに1回だけ同じ KV（キー `data`）に置き、起きたらそれで機械を作り直す。新しいデータを公開しても、動いているルームは作ったときのデータを使い続ける（要件定義書の例外30）。`data` のないルーム（置くようにする前に作ったもの）は続けない。
- **変わったときだけ書く:** `RoomCore` は最後に `save()` で渡した（戻したルームは戻した）局面、デモ、参加証、版番号を覚えておき、どれかが置き換わっていれば `dirty` とする（どれも中身を書き換えずに置き換えるので、操作ごとに印を付けなくてよい。戻すときに締め切った分は `dirty` になる）。DO は `dirty` のときだけ書き、書いてから配る（保存できなかった操作を端末に見せない）。却下した賭け、同じ操作番号の送り直し、古い版番号や今はできない司会者の操作は書かず、最後の操作の時刻（`touchedAt`）も動かさない。名前もチームも変わらない `member.update` は、書かず、誰にも配らない。ルームを作るときは、`data` と `room` を1つのトランザクションで書く。
- **書けなかったとき:** 書き込みの無料枠を使い切ったときなど、`kv.put` が投げたら、`room save failed` を記録し、覚えている状態を保存してある状態に戻す（起きたときと同じ読み込み）。何も配らず、送った端末にだけ今ある却下の知らせ（`RoomCore.refuse`。賭けは `bet.rejected` の `invalid`、司会者の操作は `admin.rejected` の `invalid`、名前とチームの変更は今の局面）を返す。アラームでは投げてランタイムにやり直させ、参加（RPC）では投げてサーバー関数を 500 にする。
- **デモは別の機械:** 本番の状態と取り消しの履歴に触れない。
- **取り消しは1段階:** 1つ前のスナップショットだけを持って戻す。
- **版を固定する:** 6.0.0-beta.8 に固定し（^ を付けない）、使う API を少なく保つ。試験段階の `xstate/durable` は使わない。

## 8. API、WebSocket、データ

### API

データセットを上げる、消す、再ビルドを始めるための API は作らない（12/4 決定）。データセットは手元から cf CLI で Workers KV に直接上げ、公開は main へのマージで Workers Builds が行う（下の「上げ方」）。

このためアプリに認証のコードは要らない。KV に書けるのは、cf CLI で Cloudflare にログインした人だけになる（ビルドは読むだけ）。

| メソッドとパス | 用途 |
| --- | --- |
| `createRoom`（サーバー関数、POST） | ルームを作る。設定（初期コイン、曲数、制限時間）を受け取り、4桁の部屋番号を返す |
| `peekRoom`（サーバー関数、POST） | 参加する前にルームをのぞく。局面とチームごとの人数を返す。なければ `notFound()` を投げる |
| `joinRoom`（サーバー関数、POST） | ニックネームとチームを登録して参加する。参加証（`{ code, memberId, token }`）を返す。ゲームが始まっていれば `started` |
| `GET /parties/room/{code}?memberId=&token=` | ルームの WebSocket。`routePartykitRequest` がルームの Durable Object へつなぐ。Origin が自分のサイトでなければ 403、部屋番号の形が違えば 404、連打なら 429。参加証が合わなければ、つないだあとに 4001 で閉じる |

サーバー関数の URL は TanStack Start が決めるので、表の3行はパスではなく関数の名前で書く。決まった URL を持つのは WebSocket だけ。PR #1 の `/api/health` と `/api/client-errors` は外す（12/4 決定）。

### WebSocket のメッセージ

形は `src/shared/protocol.ts` に定義する（端末から来るものは Valibot の `ClientMessageSchema`、サーバーから送るものは型の `ServerMessage`）。

| 種類 | 向き | 中身 |
| --- | --- | --- |
| `room.data` | サーバー → つないだ端末（`room.snapshot` より先に） | ルームが使うデータセット（作ったときのもの）。曲の答え（`answers`）は空にして送る（`src/shared/dataset.ts` の `withoutAnswers`）。歌手と曲の一覧、盤面はここから描く |
| `room.snapshot` | サーバー → 全員（接続直後はつないだ端末へ） | `serverNow` と `view`（部屋番号、版番号、局面、設定、チームと残高、メンバー、歌手、曲、開示した曲の数、流した曲、締切時刻、いまの曲の賭け、開示した曲の正解ワードの ID（`answers`、revealed のときだけ。ほかは null）、最終結果、デモ）。払い戻しと増減は載せず、端末が賭けと正解ワードと `room.data` のオッズから同じ計算（`settleRound`）で出す。賭け以外が変わるたびに、同じものを全員へ |
| `bet.applied` | サーバー → 全員 | 受け付けた操作（置いたチップか、取り消しの操作番号と外したチップの操作番号）、そのチームの新しい残高、デモかどうか。もう置かれたチップと同じ操作番号の `bet.place` には、送った端末にだけ同じものを返す |
| `bet.rejected` | サーバー → 送った端末 | 却下した操作番号と理由（`insufficient`、`closed`、`notYours`、`invalid`） |
| `admin.accepted` | サーバー → 送った端末（全員への `room.snapshot` のあと） | 司会者の操作を受け付けた。端末は次の操作を送れるようになる |
| `admin.rejected` | サーバー → 送った端末 | いまの版番号と理由（`stale` は版番号が古い、`invalid` はいまはできない） |
| `bet.place` | 端末 → サーバー | 操作番号（端末で作る UUID）、ワードのID、チップの額 |
| `bet.undo` | 端末 → サーバー | 操作番号と、外すチップの操作番号（`target`） |
| `member.update` | 端末 → サーバー | ロビーでのニックネームやチームの変更。受け付けなければ、送った端末にだけ `room.snapshot` を返して表示を戻させる |
| `ping` | 端末 → サーバー | JSON でない文字列。つながっているかの確かめ。ルームは `setWebSocketAutoResponse` で休止から起きずに `pong` を返す |
| `admin` | 司会者モードの端末 → サーバー | `expectedVersion` と `action`（`updateSettings`（変えた項目だけ）、`addTeam`、`startGame`、`changeArtist`、`showTitle`、`betStart`、`abort`、`reveal`、`undo`、`nextSong`、`final`、`end`、`playAgain`、`close`、`demoStart`、`demoReveal`、`demoRetry`、`demoEnd`） |

- **スナップショット方式:** 曲名の表示、BETスタート、締め切り、開示などの局面ごとのメッセージは作らない。参加、設定、局面の切り替え、締め切り、開示、デモなど、賭け以外が変わるたびに、同じ `room.snapshot` を全員に配る。端末は届いたものをまるごと `atoms.snapshot` に入れ、画面はそこから作る。賭けだけは数が多いので、差分の `bet.applied` で配る。
- **参加証はクエリで送る:** `joinRoom` が返す参加証の `memberId` と `token` を、WebSocket の URL のクエリ（`?memberId=&token=`）に付けてつなぐ。ルームは `onConnect` で確かめ、合わなければ 4001 で閉じる（端末はつなぎ直さず、参加証を消して参加の画面に戻る）。URL のクエリは Workers のログに残さない（`redactQueryString`）。
- **メッセージのたびに確かめ直す:** 通った接続には参加証を持たせ、メッセージが届くたびにルームの記録と照らし直す。同じ部屋番号でルームを作り直す前の接続から、遅れて届いたものを捨てるため。送った端末にだけ返すときは、接続に持たせた（確かめた）参加証のメンバーの ID で送り先を選ぶ。接続の ID（`_pk`）と札は端末が決められるので、送り先を選ぶのに使わない。
- **届いたメッセージの検査:** JSON の文字列を `ClientMessageSchema` で確かめ、合わなければ黙って捨てる。
- **1つの接続から受ける数:** 接続ごとに、1秒に20通ずつ戻り40通までためられる枠（トークンバケツ）で数え、使い切ったら 1008 で閉じて `room flood` を1回記録する。人のいちばん速い連打（1秒に10通前後）では届かない。`ping` はランタイムが答えてルームに届かないので数えない。枠は参加証と一緒に接続の添え書き（`serializeAttachment`）に置くので、休止から起きても続く。

### データセットのJSON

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

- 上げる前に手元で検査する: IDの重複、`answers` と `board` が `words` にないIDを指していないか、`board` があるとき `answers` がすべて `board` に入っているか、`odds` が1より大きい数か。ファイル名は `{歌手のID}.json` にそろえる（違えば検査で落ちる）。定義は `src/shared/dataset.ts` の Valibot の1つだけを使い、`vp run check-data <ファイル>`（`scripts/check-data.ts`）で確かめてから上げる。ビルドでも同じ検査をし、だめならビルドを止めて公開しない。
- 正解ワードは前もって端末に入れない。端末に渡すデータセットは答えを抜いたもので、開示したときにその曲の正解ワードの ID だけを局面に載せる（要件定義書の未決事項13 の「開示のときだけサーバーから送る」の方。「結果発表は正解ワードのIDだけを受け取れば、端末側で点数計算と演出ができる形にする」）。

### 保存先は Workers KV（12/5 決定。12/4 の R2 から変えた）

12/4 は「JSONを上げて、ビルドでそのまま使う」流れに素直な R2 にした。ところが R2 は、無料枠の中で使うだけでも支払いの登録（R2 の課金のサブスクリプション）が要る。従量課金の製品を有効にせず、無料プランのままで使えるものにしたいので、Workers KV に変えた（12/5 決定）。歌手1人分の JSON を1つのキー（`datasets/{artistId}.json`）に入れる。値は1つ 25 MiB まで入るので足りる。

使うのはビルドの前の `pull-data` だけで、Worker は動いているあいだ KV を読まない。このため Worker に KV のバインディングは付けない。

D1 は使わない。D1 が合うのは曲やワードを1件ずつ検索・修正したいときで、今回はまとめて差し替えるだけ。ゲーム中の点数や賭けはルームの Durable Object の SQLite が持つ。

本物のデータセットはまだ KV に上げていない。それまでは、リポジトリの `src/data/` に架空のサンプル（`sample-a.json`、`sample-b.json`）を置いてビルドする。試しのデータセットの上げ方と消し方は `docs/cloudflare.md` に書く。

### 上げ方（cf CLI、12/4 決定）

管理API は作らず、手元から cf CLI で Workers KV を直接操作する。コマンドの形は `cf` 1.0.0-rc.7 の `--help` と、手元の模擬（`--local`）で確かめた（12/5）。

```sh
vp run check-data datasets/artist-a.json   # 上げる前の検査
cf kv keys put datasets/artist-a.json --namespace-id <名前空間の ID> --file datasets/artist-a.json
cf kv keys list --namespace-id <名前空間の ID> --prefix datasets/
cf kv keys delete datasets/artist-a.json --namespace-id <名前空間の ID> --force
DATASETS_KV=<名前空間の ID> vp run pull-data   # KV の中身で src/data を置き換える（ビルドの前）
```

- **ログイン:** 手元は `cf auth login`。ビルドは Workers Builds の中で動くので、KV を読む権限はそちらのトークンに要る（13章）。
- **キーはそのまま書く:** キーの `/` は cf が URL に入れるときに直す。自分で `%2F` にすると別のキーになって見つからない。
- **すぐには見えない:** KV は結果整合で、書いた値がほかの場所から見えるまで 60 秒かそれ以上かかることがある。上げてすぐにビルドを始めず、少し待つ。
- **検査は上げる前とビルドの2回:** KV は中身を見ずに保存するので、上げる前の検査を飛ばしても、ビルドで同じ検査をして止める。動いている版は前のデータのまま残る。
- **再ビルド:** 上げたあとは、Cloudflare のダッシュボードで Workers Build を再実行するか、main にマージして出し直す。
- **版番号:** 管理API が返すはずだった版番号はなくす。KV の一覧には更新日時が出ないので、どれがいつ上がったかは KV では分からない。ビルドに入っているデータの版は `dataVersion`（全データセットの中身から作る12文字のハッシュ）で、ルームが作ったときに置くデータ（キー `data`）にも入れ、どの版で動いているルームかを確かめられるようにする。

### ビルド時の読み込み

1. 手元で検査したデータセットを、cf CLI で Workers KV の `datasets/{artistId}.json` に上げる。
2. ビルドの前に `vp run pull-data`（`scripts/pull-data.ts`、名前空間の ID は環境変数 `DATASETS_KV`）が、`cf kv keys list`（ページに分かれるので最後までたどる）と `cf kv keys get` で全歌手のデータセットを取ってきて、`src/data/` の JSON を置き換える。全部取れてから置き換えるので、途中で失敗してもいまのファイルが残る。`datasets/` に1つもなければ止める。本物を上げたら、Workers Builds のビルドのコマンドの頭にこれを足す（いまは入っていない）。
3. `vp run build` で画面と Worker を作る。Vite の仮想モジュール `virtual:datasets`（`scripts/datasets-plugin.ts`）が `src/data/*.json` を同じ定義で検査し、`datasets` と `dataVersion` として Worker に埋め込む（画面には入れない）。だめならビルドを止める。
4. `cf deploy --prebuilt` で公開する。公開すると Durable Object が作り直され、WebSocket がいったん切れる（端末は自動でつなぎ直す）ので、ゲームの最中には公開しない。
5. データの版が変わっても、動いているルームは作ったときのデータを使い続ける（要件定義書の例外30）。同じルームの「もう一度遊ぶ」も作ったときのデータのままで、新しいデータは公開のあとに作ったルームから使う。端末はつないだときにルームからデータを受け取るので、読み込み直さなくてよい。

## 9. テスト方針と開発ツール

### 道具（2026-12-04 時点）

| 道具 | 版 | 使い方 |
| --- | --- | --- |
| Vite+（`vp`） | 1.9.0 | 開発、検査、テスト、ビルドのコマンドを1つにまとめる。Vitest、oxlint、oxfmt、tsrs が入っている |
| pnpm | 12.26.0 | パッケージ管理。`package.json` の `packageManager` で版を固定する |
| Vitest | 5.1.2（Vite+ に同梱） | 単体テストとモデルのテスト |
| @xstate/test | 2.0.0-beta.5 | モデルベースのテスト。fast-check と xstate 6 が要る |
| model-based-testing の Skill | `statelyai/skills` | XState の作者の Stately が出しているテストの書き方。中身を読んで下の方針にした |
| @mizchi/mutator | 0.5.7 | ミューテーションテスト。コードをわざと壊して、Node で流すテストの全部が落ちるかを見る。設定は `mutator.config.json`（12/6。`docs/testing.md`） |
| @tanstack/oracles | 0.0.1（アルファ） | オラクル（法則、モデル、駆動、判定を1つにした性質のテスト）と、抜けの検査 `oracle-gaps`（12/6。`docs/testing.md`） |
| react-doctor | 0.9.23 | React のコードの問題（無駄な描き直し、effect の誤用など）を見つける |
| tsrs | 7.1.0（ベータ） | 速い型検査。`vp check` と `typecheck` で使う |
| Playwright | 最新 | モデルのテストを本物の画面で流すとき（`@xstate/test/playwright`） |
| knip | 6.51 | 使っていないファイル、export、依存を見つける。設定は `knip.jsonc`。コミットのフックで流す（CI では流さない） |
| hk | 2.15.0 | Git のフック（jdx）。設定は `hk.pkl`（Pkl）。コミットで書式・lint・型・knip・React Doctor・jactionlint・mutator、プッシュで `vp test` と mutator を流す。`mise.toml` で入れ、`pnpm install` の prepare が `hk install` を流す（12/6。`docs/testing.md`） |
| jactionlint | 2.7.0 | GitHub Actions のワークフローと composite action の検査（jdx の、actionlint を引き継いで手入れしているもの）。コミットのフックと CI で流す（12/6） |

Skill は開発するパソコンで `npx skills add statelyai/skills --skill model-based-testing` で入れる。

### コマンド

| コマンド | すること |
| --- | --- |
| `vp install` | 依存を入れる（pnpm） |
| `vp dev` | 開発サーバー（Workers の中で動く） |
| `vp check` | 書式、lint、型をまとめて検査 |
| `vp test` | 単体テストとモデルのテスト（Node だけで動く分） |
| `vp run typecheck` | `tsrs --noEmit` |
| `vp run gaps` | `oracle-gaps`。ルームのルールとチップと金貨の山の置き方を壊し、オラクルが断るかを1つずつ確かめる（数十分。`docs/testing.md`） |
| `vp run test:mutation` | `mutator --since main`。main から変えたところだけ壊して試す（手元で。`docs/testing.md`） |
| `vp run test:mutation:all` | `mutator`。`src` の全部を壊す（作り置きがなければ約35分。2回目からは変わった分だけ） |
| `vp run doctor` | `react-doctor --no-telemetry --no-supply-chain --yes`。全体を見る。設定は `doctor.config.jsonc`（外へは何も送らない） |
| `vp run e2e` | Playwright の e2e（本物のブラウザ。グループだけなら `e2e:effects`、`e2e:flows`、`e2e:vrt`。`docs/testing.md`） |
| `vp run build` | 画面と Worker を作る（中で `cf build`。出力は `.cloudflare/output`） |
| `vp run check-data <JSON>...` | データセットを上げる前の検査 |
| `pnpm knip` | 使っていないファイル、export、依存を探す（コミットのフックで流す。CI では流さない） |
| `hk check --all` / `hk fix --all` | コミットのフックと同じ検査（mutator を除く。React Doctor は全体）を全部のファイルに流す / 直す |
| `vp run pull-data` | Workers KV のデータセットで `src/data` を置き換える（`DATASETS_KV` に名前空間の ID） |

### テストの層

| 層 | 何を | どう | 速さ |
| --- | --- | --- | --- |
| ルール | `RoomCore`（機械、賭けの台帳、締め切り、取り消し） | @xstate/test のモデルを Node で流す。偽の時計 | 速い、毎回 |
| 計算 | 払い戻し、順位、データセットの検査 | Vitest の単体テスト | 速い、毎回 |
| 端末の状態 | Jotai の atom（`atoms.cardStack`、`atoms.spendable`、`atoms.screen`、つなぎ直しの突き合わせ） | Vitest で store を作り、メッセージを `store.set` して確かめる | 速い、毎回 |
| 法則（オラクル） | 賭けの台帳、ルームとデモの機械、RoomCore（保存と復元、断り、入口）、チップと金貨の山の置き方 | `test/oracles/` の `oracleProperty`。要件から書いたモデルと不変条件で、生成した履歴と作った履歴を判定する | 速い、毎回 |
| 画面 | ユーザーが見て押せるもの（6.6 の表） | 同じモデルを `createPlaywrightSut` で本物の画面に流す | 遅い、PR ごと |
| テストの強さ | 上の全部のうち Node で流すもの（workerd の中のテストは除く） | @mizchi/mutator（`vp run test:mutation`） | 変えたところだけ。コミットのフック（45 秒まで）とプッシュのフック（240 秒まで）、手で（CI には入れない） |
| テストの強さ（法則） | オラクルの持ち主の6つのファイル | `oracle-gaps`（`vp run gaps`）。生き残りを種類で分けて出す | 手元で、法則やルールを変えたとき |

### モデルベースのテストの書き方（Skill から）

1. **モデルは要件から書く:** 要件定義書の状態遷移と例外の表から書き、コードを見て書かない。コードから取った部分には印を付け、ユーザーに確かめる。
2. **見えるものと押せるものだけ:** ユーザーが行き来する画面のまとまりごとに1つのモデルにする。ルームの進行（参加者の目）、司会者モード、つながりの3つを考えている。
3. **要件の番号を付ける:** `schemas` に `meta: types<{ requirements?: string | string[] }>()` を宣言し、遷移と状態ごとに `meta.requirements` で要件定義書の F 番号や例外の番号を書く。関数の遷移は `{ to: (…) => …, meta }` の形にすると番号を付けられる。モデルに遷移のない「断る」操作（`checkUnhandled` で確かめるもの）は、番号を名前に入れた `temporal` の `sometimes` にして、カバレッジに出す。
4. **行き先は書いたとおりに:** `target` は遷移の中に直接書き、関数の遷移は `if` から始める。図に分かれ道が描かれるようにするため。
5. **分かれ道を確かめる:** 関数の遷移は、分かれ道が何本あってもカバレッジの印が1つなので、片方だけ通っても「通った」になる。分かれた先が違う状態なら `stateNodes: 1` で確かめる。同じ状態のまま返事だけが変わる分かれ道（残高が足りない、ほかの人のチップ）は、`temporal` の `sometimes` で通ったことを確かめる（beta.5 の `coverage.eventCases` は入力の種類を名前で分けないため）。
6. **モデルを先に見せる:** Stately でモデルを図にし、ユーザーに確かめてから、画面につなぐ部分（SUT）を書く。変えるたびに図を見せる。Stately の道具（`@statelyai/sdk` と Stately のエディタ）がいるので、開発するパソコンで行う。
7. **同じ形で比べる:** `projectModel(snapshot)` と `read()` は同じ形を返し、画面に見えるものだけを入れる。すぐ消える通知（Toast）は入れない。
8. **毎回同じところから:** SUT は `create()` で新しいルームを作ってから始め、`settle()` で画面が落ち着くのを待つ。
9. **入力は種類で:** チップの額は `cases` で「残高で足りる」「足りない」のように種類で書き、具体的な値は SUT が決める。
10. **増え続ける値を区切る:** 賭けの数や曲数のように増える context は `stopWhen` で区切る。画面につなぐ前に、SUT なしで道の数を数え、テストの時間の見当を付ける。
11. **道を全部通す:** CI では `pathGenerator: 'edges'` の `testPaths` を流し、`assertTestCoverage(coverage, { transitions: 1, transitionTargets: 1, stateNodes: 1, requirements: 1, unknown: 'fail', sutComparisons: 1 })` で、全部の遷移、行き先、状態、要件の番号を通り、画面との比較が1回以上あったことを確かめる。`simple` は道が増えすぎ、この門を満たせないので使わない。
12. **時間と順番:** 締め切りの猶予や、届く順番が効くところは `propertyTest` で試す。`commands.advance` で偽の時計を進め、`temporal`（`respond`、`sometimes`）で「BETスタートのあと、いつかは必ず締め切りになる」を、`reachable` で「どの局面からも結果発表に行ける」を確かめる。
13. **同時の操作:** 2人の同時タップと、司会者2人の同時の操作は `runParallelPropertyCommands` で流し、`checkLinearizable` で、どの順に1つずつ処理したことにしても説明が付くかを確かめる。
14. **落ちた道を残す:** `@xstate/test`（入口はパッケージの本体）の `testPaths` と `propertyTest` に `failures: true` を渡すと、落ちた道が `.xstate-test/` に保存され、次に先に流れる（`.gitignore` に入れてある）。`@xstate/test/vitest` の `it.model` はカバレッジを返さず門を掛けられないので使わない。カバレッジは Skill の `scripts/coverage-viewer.mjs` で図に色を付けて見る（Stately の道具がいるので、開発するパソコンで）。

古い E2E テストはないので、Skill の「E2E を置き換える」手順（突き合わせの台帳）はいまは使わない。

**いまのモデルのテスト（`test/model/`）:**

| テスト | 流し方 | 数 | 門 |
| --- | --- | --- | --- |
| ルームの進行（`room.model.test.ts`） | `testPaths`、`edges`、`cases`、`checkUnhandled`、`temporal` の `sometimes` 17 | 4342 本の道、57058 歩、画面との比較 61400 回 | 状態 16/16、状態ノード 25/25、イベント 30/30、遷移 52/52、行き先 52/52、要件の番号 52/52、`sometimes` 17/17 |
| 締め切りと猶予（`deadline.model.test.ts`） | `propertyTest`、`seed: 42`、`until` で全部の遷移と要件を通り300回 | 300 回、画面との比較 6301 回 | 遷移 5/5、行き先 8/8、要件の番号 5/5、`sometimes` 4/4、`reachable` |

- **確かめていること:** 局面、デモの局面と練習のチップの数、開示まで済んだ曲の数、メンバーの名前、チームの数、設定の初期コイン、チームごとの残高（ロビーの外）、いまの曲のチップの額、賭けの操作への返事（受け付けた、足りない、受付終了、ほかの人のチップ）。モデルは残高の決まり（置くと減る、外すと戻る、中断で戻る、開示で当たりの額 × オッズを足す、開示の取り消しで戻る、次の曲名で救済の100枚、開始で初期コインを配る）を要件から持つ。わざと中断の払い戻しと開示の払い戻しを壊すと、ルームのモデルのテストが落ちる。
- **確かめていないこと:** 人数の上限（`MAX_MEMBERS`。RoomCore に差し替える口がないので `room-core.test.ts` で確かめる）、最終結果の中身（優勝、最高配当ワード）、2チーム以上が賭けたときの残高（全員チーム1に入る）、デモの練習用のコインの額、同時の操作（`runParallelPropertyCommands` はまだない）。画面（Playwright）にはまだつないでいない。
- **（設計）の印:** 要件にない決めごと（チームの上限8、救済を「1枚も置けない」ときに広げた、曲名表示の取り消しで救済の分も戻す、もう一度遊ぶで歌手を残す など）はモデルのコメントに「（設計）」と書いた。要件の数（チップの額、猶予の3秒、救済の100枚、チームの上限）は実装から読み込まず、モデルに書いた。

**必ず通す道（例）:** 参加して開始する、BETスタートから締め切りを経て開示する、締め切りから3秒以内と過ぎてからの賭け、残高を超える同時のタップ、取り消し（自分の最後の1枚、他人の分は外せない）、中断して曲名表示に戻る、開示の取り消し、デモの出入りで本番が変わらない、開始後の参加の拒否、司会者2人の同時の操作、つなぎ直して送信中の操作を突き合わせる。

### 単体テストとミューテーションテスト

- 払い戻し、順位、データセットの検査は、純粋な関数にして Vitest で書く。
- mutator（12/6）は `vp run test:mutation`（`--since main`）で、main から変えたところだけを壊す。Node だけの設定（`vitest.oracle.config.ts`）で流し、workerd の中のテストは使わない。落ちなかった壊し方が出たら、テストを足すか、要らないコードを消すか、同じ動きなら `mutator accept` で理由を付けて `mutator.accepted.json` に残す（コミットする）。作り置きと報告の `.mutator/` は `.gitignore` に入れた。CI には入れない（12/6 までプルリクエストごとに流していたが、CI でいちばん長いジョブ（8分半）だったので外した）。代わりに hk の Git のフックで、コミットのときは stage した差分を 45 秒まで、プッシュのときは送る範囲の差分を 240 秒まで流し、生き残りがあれば止める（受け入れたものは数えない）。測った値と生き残りは `docs/testing.md`。
- react-doctor は CI で毎回全体を見て、警告が1件でもあれば止める（0件を保つ）。CI は `react-doctor ci install` が書く公式のアクション（`millionco/react-doctor`）で流し、止めるのはプルリクエストのとき（main への push では止めない。アクションの決まり）。コミットのフックでは stage したファイルだけを見る。
- オラクル（`test/oracles/`、12/6）は `@tanstack/oracles` の `oracleProperty` で書き、`vp test` で毎回流す。`oracle-gaps`（`vp run gaps`）はオラクルだけを判定に使い、ふつうのテスト（モデルのテストを含む）は情報として流すだけなので、`test/model/` はそのまま残して、オラクルを上に足した。CI には入れない（数十分かかる）。測り方、生き残りの読み方、測った値は `docs/testing.md`。

## 10. AIで書く準備

AI は学習した古い書き方（XState v5 など）で書きがちなので、書く前に各ライブラリの公式の資料を読ませる。リポジトリの AGENTS.md に、下の資料の場所と入れる Skill をまとめて書いておく（案）。Skill や MCP を入れるのは、開発するパソコン側の準備。

| ライブラリ | AI に読ませる資料 | 入れる Skill など | 気をつけること |
| --- | --- | --- | --- |
| XState v6 | パッケージに同梱の資料（`node_modules/xstate/docs/agents.md` から） | Stately の `xstate-v6`（`statelyai/skills`） | 版は 6.0.0-beta.8 に固定。Context7 の XState の資料は v4 と v5 が中心なので頼らない |
| @xstate/test | 同梱の `README.md` と `node_modules/xstate/docs/model-based-testing.md` | Stately の `model-based-testing`（`npx skills add statelyai/skills --skill model-based-testing`） | ベータ。13章の未確認の項目を先に確かめる |
| Jotai | 公式の資料（v3） | 専用の Skill はない | v2 の書き方（`jotai/utils` の `atomFamily`）と混ざりやすい |
| React Aria Components | 公式の llms.txt と、各ページの Markdown 版 | 公式の MCP サーバー（`@react-aria/mcp`）と Agent Skill | 通知（Toast）は試験段階 |
| TanStack Start、TanStack Router | パッケージに同梱の Skill、公式の llms.txt | `@tanstack/intent` で同梱の Skill の読み方を AGENTS.md に書く | 以前の作り（Vinxi のころ）や Next.js の書き方と混ざりやすい。同梱の Skill を正とする |
| Valibot | 公式の llms.txt | 公式の Skill（`open-circle/agent-skills`）と MCP サーバー | なし |
| PixiJS | 公式の llms.txt（v8.23） | 公式の Skill（`pixijs/pixijs-skills`） | 結果発表のコインと最終結果の演出だけに使う |
| PartyServer、PartySocket | 各パッケージの README | 専用の Skill はない | API が小さいので README で足りる |
| Cloudflare（Workers、Durable Objects、Workers KV） | 公式の TanStack Start の手引きと Durable Objects の資料 | 公式の Skill 集（`cloudflare/skills`） | 手引きと TanStack の同梱の Skill が食い違ったら TanStack 側を正とする |
| Vite+、mutator、react-doctor | 各パッケージの README | なし | 新しい道具なので、使う前に README で今の版のコマンドを確かめる |

## 11. 無料プランの上限（2026-12-04 時点）

上限を超えると、その種類の操作が UTC 0 時（日本時間 9 時）までエラーになる。課金はされない。

| 対象 | 無料枠 | このゲームでの見込み |
| --- | --- | --- |
| Workers のリクエスト | 10万/日。静的ファイルの配信は数えない | 画面はほぼ静的ファイルなので API の分だけ |
| Workers の CPU 時間 | 10ミリ秒/リクエスト、メモリ 128 MB | 重い計算は端末でするので収まる |
| Durable Objects のリクエスト | 10万/日。WebSocket の受信は20通で1リクエスト、送信は数えない | 1曲で約10リクエスト（4章） |
| Durable Objects の稼働時間 | 13,000 GB-s/日 | Hibernation API なら待ち時間は数えない |
| Durable Objects の保存 | 5 GB、読み取り500万行/日、書き込み10万行/日（`put` と `delete` と `setAlarm` が1回1行。アカウント全体） | ルームの状態は小さい。書くのは局面が変わったときだけで、10曲20人のゲームで約2,100行、100人15曲で約30,200行（4章） |
| Workers KV | 読み取り10万/日、書き込み1,000/日、削除1,000/日、一覧1,000/日、1 GB、値は1つ 25 MiB まで（2026-12-05 に確かめた。cf CLI とダッシュボードの操作も数える） | cf CLI で上げる分と、ビルドごとに一覧1回と歌手の数だけの読み取り（本物はまだ上げていない） |
| 静的ファイル | 1つの版に2万ファイル、1ファイル 25 MiB まで | 画面のファイルだけ。音はその場で作るのでファイルがない |

## 12. 既存リポジトリ（PR #1）との整合

PR #1 は取り下げ、このブランチに置き換えた。このブランチは main から始め、PR #1 の土台のコミット（Cloudflare Workers の土台、`cf`、`cloudflare.config.ts`、ログとエラーの扱い、連打対策、本番と検証の2環境）を取り込んで、その上に TanStack Start の画面とルームの Durable Object を足し、1つの Worker にまとめた。

| PR #1 との違い | どうしたか |
| --- | --- |
| 画面（PR #1 は静的 HTML） | TanStack Start の画面を配る。入口の `src/server.ts` は `/parties/*` を `routeParty` に、残りを TanStack Start に渡す |
| PR #1 の Hono、`/api/health`、`/api/client-errors` | 消した（12/4 決定）。ロガーと連打対策のバインディングは、TanStack Start のミドルウェアと `src/server/party.server.ts` で使う |
| Durable Object | ルームの Durable Object を足した（`cloudflare.config.ts` の `exports` の `Room`、SQLite）。バインディングは `ROOM` |
| デプロイの道具（PR #1 は `cf`） | `cf` にそろえ、Wrangler の設定ファイルは使わない（12/4）。`@cloudflare/vite-plugin` が `cloudflare.config.ts` を直接読む。本番は `vp run build`（中で `cf build`）のあと `cf deploy --prebuilt`。検証は `vp build --mode staging` のあと `cf deploy --prebuilt --mode staging`（`cf build` と `cf deploy` は TanStack Start の構成に `--mode` を渡せないため。`vp run deploy:staging` がこの2つを続けて行う） |
| 公開（PR #1 は GitHub Actions の Deploy） | Cloudflare の GitHub 連携（Workers Builds）にした。main に入ると本番へ出る。ビルドのコマンドは `pnpm install --frozen-lockfile && pnpm exec vp run build`、デプロイのコマンドは `pnpm exec cf deploy --prebuilt`（`docs/cloudflare.md`） |
| CI のコマンド | `.github/workflows/ci.yml` は検査だけ: `cf workers types`、`vp check`、React Doctor（公式のアクション）、jactionlint（公式のイメージ）、`vp test`、`vp run build`、`cf deploy --prebuilt --dry-run`（検証環境も同じく `--mode staging` で）、e2e と VRT。knip と mutator は CI では流さず、hk の Git のフックで流す（`hk.pkl`、`docs/testing.md`）。外のアクションは commit で、イメージは digest で固定する。Cloudflare へは何も送らない |
| フォルダ構成 | 下のとおり |

```
src/
  server.ts            入口（/parties/* は routeParty へ、残りは TanStack Start へ。Room を書き出す）
  start.ts             TanStack Start の共通のミドルウェア（リクエスト ID、ログ、見出し、大きさと連打の制限、CSRF の対策）
  router.tsx           TanStack Router の設定
  routeTree.gen.ts     経路の表（生成物）
  datasets.d.ts        virtual:datasets の型（読むのは Worker だけ）
  vite-env.d.ts
  routes/              画面（__root.tsx、index.tsx、new.tsx、room.$code.tsx）
  components/          画面の部品（盤面、ワードのカード、チップ、司会者のシート、確認ダイアログ、結果、コインの演出など）
  client/
    atoms.ts           Jotai の atom をすべて
    session.ts         PartySocket でつなぎ、ルームごとの store を作る
    pass.ts            参加証を localStorage に置く
    room-url.ts        /room/$code の部屋番号（params.parse）と search（?perf=1）
    transition.ts      ルームの中の画面の切り替え（局面の移り変わりの種類を付けて Transition で入れる）
    perf.ts            計測の表示（?perf=1 のときだけ遅れて読む。docs/performance.md）
    effects/           演出（runner.ts は PixiJS の演出の進み方、stage.ts は canvas と毎コマの回し方、hit.ts は結果発表のコイン、
                       winner.ts は最終結果、flight.ts はチップが飛ぶ動き、sound.ts は Web Audio の効果音）
  server/
    party.server.ts    /parties/* を routePartykitRequest でルームへつなぐ
    common.server.ts   見出し、大きさと連打の制限、1行のログ
    log.server.ts      ロガーとリクエスト ID
    rooms.functions.ts サーバー関数（createRoom、peekRoom、joinRoom）
    room.server.ts     Room（Durable Object）。RoomCore への橋
    room-core.ts       RoomCore（ルールの核。I/O を持たない）
    room-machine.ts    ルームの機械（XState v6）
    demo-machine.ts    デモの機械
    room-ledger.ts     賭けの台帳（本番とデモで共通）
  shared/
    protocol.ts        メッセージ、参加証、局面の形
    rules.ts           設定、チップの額、猶予などの決まり
    dataset.ts         データセットの定義と検査
    payout.ts          払い戻しと順位
    demo.ts            練習の盤面
  data/                Worker のビルドに埋め込むデータセット（いまは架空の sample-a.json、sample-b.json）
  styles/              app.css
scripts/
  datasets.ts          データセットを読んで検査する（check-data とビルドで共通）
  datasets-plugin.ts   virtual:datasets の Vite プラグイン
  check-data.ts        上げる前の検査（vp run check-data）
  pull-data.ts         Workers KV から src/data へ取ってくる（vp run pull-data）
test/
  *.test.ts            atoms、common、log、room-core、room-url、shared の単体テスト（Node）
  fixtures.ts          テストで使うデータと偽の時計
  datasets.ts          テストのデータセット（RoomCore を読み込まずに使えるよう fixtures.ts から分けた）
  model/               @xstate/test のモデルのテスト（room、deadline）
  oracles/             @tanstack/oracles のオラクル（room、room-core、chip-layout、coin-layout。docs/testing.md）
  worker/              workerd の中で動かす、WebSocket の入口とルームのテスト、経路の表のテスト
```

## 13. 設計の未決と未確認

- `@xstate/test/vitest` の `it.model` が Vitest 5 で動くか。動くが、カバレッジを返さないので門を掛けられず、いまは使っていない（9章）。
- ~~mutator が Cloudflare の Workers のテスト環境で動くか。~~ 動かない（12/6、0.5.7）。最初の流し（dry run）は通るが、時間切れの流し直しで mutator がテストの流し手を作り直すと、`@cloudflare/vitest-plugin` が `Message received from Worker before initialisation` で落ちる。Node の設定（`vitest.oracle.config.ts`）だけで、`src` の全部を壊すことにした（`docs/testing.md`）。
- Cloudflare の Vitest の環境（workers pool）が Vitest 5 に対応しているか。
- Vite+ 1.9 で React が二重に読み込まれないか。
- tsrs が Workers の型と XState v6 の型を正しく読めるか。だめなら `tsc` に戻す。
- @xstate/test beta.3 の既知の問題（`/paths` からの `failures`、Playwright 1.64 の型、関数の遷移のカバレッジ）が beta.5 で直っているか。本体の入口の `failures` は `propertyTest` でも `advance` を流し直す（保存した道を直したあとに流すと通って消える）ことを確かめた。関数の遷移のカバレッジは beta.5 でも分かれ道を見分けない。
- 本物のアカウントでの `cf kv keys` の出力の形。手元の模擬（`--local`）では、`get` は値のバイト列だけを出し、`list` はキーの名前の配列を標準出力に、次のページの目印（`result_info: {"count":…,"cursor":…}`）を標準エラーに出した（`--quiet` だと出ない）。`pull-data` はこの形を前提にしている（12/5）。
- Workers Builds のビルドの中で、`cf kv keys list` と `get` が通るか（ビルドのトークンに KV を読む権限が要るか）。
- Workers Builds の設定（ビルドのコマンド、デプロイのコマンド、Node 24 と pnpm 12.26）を、本物のアカウントでまだ確かめていない。
- KV の名前空間を作り、本物のデータセットを上げる。そのあと `pull-data` をビルドのコマンドに足し、架空のサンプルを外す（KV の試しのデータセットは、本物が入ってから消す。`docs/cloudflare.md`）。
- 効果音は Web Audio でその場で作る仮のもの。音源の入手先は未決（要件定義書）。
- CSP を付けるとき、TanStack Start が埋め込む script と PixiJS が動くか。初版は付けない。
- サーバー関数の呼び出しに Content-Length が付くか。付かないと 413 になる。
- Workers Logs の画面で、Ray ID から自分の JSON のログを引けるか。
- 手元の開発（Vite の Cloudflare プラグイン）のリクエストに `cf-ray` が付くか。付かなければ UUID になる。
