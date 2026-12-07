/**
 * 画面の知らせ（src/server/reports.server.ts）とルームへの接続（src/server/party.server.ts）を、Workers Analytics Engine
 * （バインディング `TELEMETRY`、データセット `party_game_telemetry`、検証は `party_game_telemetry_staging`）に 1 件 1 点で書く。
 * Workers Logs は中身を読むためのもので指紋ごとに間引くが、こちらは間引かずに数える（どれだけの端末で、どの版で、どれだけ起きたか）。
 * 接続の点が分母になる（知らせの数 ÷ 接続の数）。
 *
 * 点の形。SQL で読むときの決まりなので、列を足すときは後ろに足し、並びと意味を変えない。部屋番号、参加証、端末の名前
 * （User-Agent そのもの）は書かない。
 *
 * | 列      | 名前        | 中身                                                                                    |
 * | ------- | ----------- | --------------------------------------------------------------------------------------- |
 * | index1  | fingerprint | 端末の知らせはサーバーが作り直した指紋（`fingerprintOf`）、ブラウザは `browser:<type>`、接続は `connect` |
 * | blob1   | event       | `client`（端末の知らせ）、`browser`（Reporting API）、`connect`（ルームへの接続）       |
 * | blob2   | kind        | 知らせの種類（`REPORT_KINDS`）か、ブラウザの知らせの type。接続は空                     |
 * | blob3   | sub         | 種類ごとの小さな値（演出の名前、段、React の口、要素の種類を `/` でつなぐ。ブラウザは reason など）|
 * | blob4   | route       | `routeOf` のパス（`/`、`/new`、`/room/:code`、`/other`）                               |
 * | blob5   | build       | 端末のビルドの ID（なければ空）                                                         |
 * | blob6   | version     | Worker のバージョン ID                                                                  |
 * | blob7   | versionTag  | Worker のバージョンのタグ（なければ空）                                                 |
 * | blob8   | browser     | `chrome`、`safari`、`firefox`、`edge`、`samsung`、`other`                               |
 * | blob9   | os          | `ios`、`android`、`windows`、`macos`、`linux`、`other`                                  |
 * | blob10  | severity    | `fatal`、`error`、`warn`、`info`                                                        |
 * | blob11  | message     | ならした文（`normalizeMessage`、120 文字まで）                                          |
 * | blob12  | file        | スタックのいちばん上のファイル（`stackFiles` の 1 つめ。なければ空）                    |
 * | blob13  | environment | `production` か `staging`                                                               |
 * | double1 | count       | 起きた回数（端末が 1 つの画面でまとめた数。なければ 1）                                |
 * | double2 | code        | WebSocket の close の番号（なければ 0）                                                 |
 * | double3 | tries       | つなぎ直しを試した回数（なければ 0）                                                    |
 * | double4 | ms          | つなぎ直すまでの時間（ミリ秒、なければ 0）                                              |
 * | double5 | recovered   | つなぎ直せたら 1、ほかは 0                                                              |
 *
 * Analytics Engine は書く量が多いと間引いて残し、残した点に `_sample_interval` を付ける。数えるときは
 * `SUM(_sample_interval * double1)`。間引きは index1 ごとなので、同じ指紋の点はまとめて残るか捨てられる。
 */
/**
 * 知らせの重さ。`fatal` は画面が使えなくなったもの（Workers Logs には `error` で書き、Issues とメールの知らせに載せる）、
 * `error` は画面は続くが直すべきもの、`warn` は環境や一時的なもので起きうるもの、`info` は数えるだけのもの。
 */
export type Severity = "fatal" | "error" | "warn" | "info";

/** blob の並び（blob1 から）。 */
const BLOBS = [
  "event",
  "kind",
  "sub",
  "route",
  "build",
  "version",
  "versionTag",
  "browser",
  "os",
  "severity",
  "message",
  "file",
  "environment",
] as const;
/** double の並び（double1 から）。 */
const DOUBLES = ["count", "code", "tries", "ms", "recovered"] as const;

/** 1 点の中身。Worker の版と環境は env から、端末の種類は User-Agent から、ここで埋める。書かないものは空か 0。 */
export type Telemetry = {
  event: "client" | "browser" | "connect";
  fingerprint: string;
  severity: Severity;
  route: string;
  userAgent: string;
  kind?: string;
  sub?: string;
  build?: string;
  message?: string;
  file?: string;
  count?: number;
  code?: number;
  tries?: number;
  ms?: number;
  recovered?: boolean;
};

/** 1 点を書く。書けなくても（バインディングがない、落ちている）投げない。数えられないことで知らせや接続を止めない。 */
export function writeTelemetry(env: Env, telemetry: Telemetry): void {
  try {
    env.TELEMETRY.writeDataPoint(pointOf(env, telemetry));
  } catch {
    // 数えられなかった点は捨てる。知らせの中身は Workers Logs に残る
  }
}

function pointOf(env: Env, telemetry: Telemetry): AnalyticsEngineDataPoint {
  const { browser, os } = agentOf(telemetry.userAgent);
  const blobs: Record<(typeof BLOBS)[number], string> = {
    event: telemetry.event,
    kind: telemetry.kind ?? "",
    sub: telemetry.sub ?? "",
    route: telemetry.route,
    build: telemetry.build ?? "",
    version: env.CF_VERSION_METADATA.id,
    versionTag: env.CF_VERSION_METADATA.tag,
    browser,
    os,
    severity: telemetry.severity,
    message: telemetry.message ?? "",
    file: telemetry.file ?? "",
    environment: env.ENVIRONMENT,
  };
  const doubles: Record<(typeof DOUBLES)[number], number> = {
    count: telemetry.count ?? 1,
    code: telemetry.code ?? 0,
    tries: telemetry.tries ?? 0,
    ms: telemetry.ms ?? 0,
    recovered: telemetry.recovered === true ? 1 : 0,
  };
  return {
    indexes: [telemetry.fingerprint],
    blobs: BLOBS.map((name) => blobs[name]),
    doubles: DOUBLES.map((name) => doubles[name]),
  };
}

/** ブラウザの種類と、それを名乗る User-Agent の文字。名乗りの少ないものから順に調べる。 */
const BROWSERS: readonly Family[] = [
  ["samsung", ["SamsungBrowser/"]],
  ["edge", ["Edg/", "EdgA/", "EdgiOS/", "Edge/"]],
  ["firefox", ["Firefox/", "FxiOS/"]],
  ["chrome", ["Chrome/", "CriOS/"]],
  ["safari", ["Safari/"]],
];
/** OS の種類と、それを名乗る User-Agent の文字。Android は Linux を名乗るので先に調べる。 */
const SYSTEMS: readonly Family[] = [
  ["ios", ["iPhone", "iPad", "iPod"]],
  ["android", ["Android"]],
  ["windows", ["Windows"]],
  ["macos", ["Macintosh"]],
  ["linux", ["Linux"]],
];
type Family = readonly [name: string, tokens: readonly string[]];

/**
 * User-Agent から、ブラウザと OS の大まかな種類だけを取る（版は取らない。種類を増やさず、端末を見分けられる値を残さない）。
 * Edge と Samsung Internet は Chrome と Safari を、Chrome は Safari を名乗るので、名乗りの少ないものから調べる。
 * iOS の Chrome（CriOS）、Firefox（FxiOS）、Edge（EdgiOS）は、それぞれのブラウザに数える。
 */
function agentOf(userAgent: string): { browser: string; os: string } {
  return { browser: firstMatch(userAgent, BROWSERS), os: firstMatch(userAgent, SYSTEMS) };
}

function firstMatch(userAgent: string, families: readonly Family[]): string {
  return families.find(([, tokens]) => tokens.some((token) => userAgent.includes(token)))?.[0] ?? "other";
}
