/**
 * lint の設定（lint/config.ts、lint/overrides.ts）が使う、禁じるものの並びと知らせの文。
 */
import type { ViteUserConfig } from "vite-plus";
import { say } from "./say.ts";

/** oxlint の overrides の1つ。 */
type Override = NonNullable<NonNullable<ViteUserConfig["lint"]>["overrides"]>[number];
/** no-restricted-properties の1つ。 */
type RestrictedProperty = { object: string; property: string; message: string };

// lint の知らせは lint/say.ts の形（[ID] 何が違反か。なぜ: …。代わりに: …）で書く。消した文書の代わりにエージェントが読む

export const NO_MOCK = say(
  "test/no-mock",
  "モックを使った",
  "モックはテストを実装の形に縛り、本物の振る舞いを確かめない",
  "本物のモジュールと本物のデータで書き、外の境界（時計、ID、保存先、ソケット、描き手）だけ test/fakes.ts の偽物を渡す（例: test/fakes.ts の FakeClock）",
);

export const NO_CALLS = say(
  "test/no-mock",
  "呼ばれた回数や引数を確かめた",
  "呼び方は実装の都合で変わり、振る舞いが正しいかは分からない",
  "出力（返した値、送ったメッセージ、画面）を確かめる",
);

/** no-restricted-imports の paths の1つ。 */
type RestrictedPath = { name: string; message: string; importNames?: string[] };

/** 画面とサーバーのコードから読み込まないテストの道具（no-restricted-imports の paths）。 */
export const TEST_TOOLS: RestrictedPath[] = ["vitest", "vite-plus/test", "@playwright/test", "fast-check"].map(
  (name) => ({
    name,
    message: say(
      "code/test-tools",
      `画面かサーバーのコードで ${name} を読み込んだ`,
      "本番の束にテストの道具が入る",
      "テストの道具は test/ と e2e/ でだけ使う",
    ),
  }),
);

/** 変数の書き忘れと見分けにくいブラウザのグローバル（confusing-browser-globals）。no-restricted-globals の1つ目からの並び。 */
export const CONFUSING_GLOBALS = [
  "event",
  "name",
  "length",
  "status",
  "parent",
  "top",
  "self",
  "close",
  "open",
  "find",
  "origin",
].map((name) => ({
  name,
  message: say(
    "code/confusing-global",
    `グローバルの ${name} を使った`,
    "変数の書き忘れと見分けにくい",
    `globalThis.${name} と書くか、引数で受け取る`,
  ),
}));

const ROOM_IO = "ルームとの接続は src/client/room-link.ts が持ち、画面は atoms を読む（例: atoms.connection）";
const SERVER_IO =
  "サーバーとは *.functions.ts のサーバー関数でやり取りする（例: src/server/rooms.functions.ts の createRoom）";
const STORAGE_IO = "端末に残す値は src/client の atom のファイルか src/client/pass.ts に置き、画面は atoms を読む";
/** 画面の部品（src/components、src/routes）が直接使わない外の仕組み。 */
export const DIRECT_IO = (
  [
    ["fetch", SERVER_IO],
    ["XMLHttpRequest", SERVER_IO],
    ["WebSocket", ROOM_IO],
    ["EventSource", ROOM_IO],
    ["localStorage", STORAGE_IO],
    ["sessionStorage", STORAGE_IO],
    ["matchMedia", "動きの設定は atoms.reducedMotion（src/client/device-atoms.ts）を読む"],
  ] satisfies [string, string][]
).map(([name, instead]) => ({
  name,
  message: say(
    "ui/no-direct-io",
    `画面の部品で ${name} を直接使った`,
    "画面から外の仕組みを読むと、テストで差し替えられず、同じ値を部品ごとに読み直す",
    instead,
  ),
}));

/** 外から来た文字を JSON として読む（src のどこでも valibot に任せる）。 */
export const NO_JSON_PARSE: RestrictedProperty = {
  object: "JSON",
  property: "parse",
  message: say(
    "boundary/valibot",
    "JSON.parse を使った",
    "形の崩れた値が型の上では正しいものとして奥まで入る",
    "v.pipe(v.string(), v.parseJson(), スキーマ) を v.safeParse に渡す（例: src/client/pass.ts の StoredPassSchema）",
  ),
};

const INSIDE_IO_WHY = "同じ入力で同じ結果にならず、テストとオラクルが割れる";
const INSIDE_IO = "時計と ID は src/server/room/service/ports.ts の RoomPorts で受け取り、引数で渡す";
/** ルームの内側の層（domain、workflow、usecase）が読まない、時計、乱数、ログ。 */
const INSIDE_IO_PROPERTIES: RestrictedProperty[] = (
  [
    ["Date", "now"],
    ["Math", "random"],
    ["crypto", "randomUUID"],
    ["crypto", "getRandomValues"],
    ["performance", "now"],
  ] as const
).map(([object, property]) => ({
  object,
  property,
  message: say("layer/no-io-inside", `ルームの内側の層で ${object}.${property} を読んだ`, INSIDE_IO_WHY, INSIDE_IO),
}));
const INSIDE_IO_GLOBALS = [
  ...CONFUSING_GLOBALS,
  ...["console", "setTimeout", "setInterval"].map((name) => ({
    name,
    message: say(
      "layer/no-io-inside",
      `ルームの内側の層で ${name} を使った`,
      INSIDE_IO_WHY,
      "ログとタイマーは service が持つ。内側は結果を返し、service がそれを見て書く",
    ),
  })),
];

/** テストを止める書き方（Vitest と Playwright）。 */
export function noSkip(objects: string[], properties: string[]): RestrictedProperty[] {
  return objects.flatMap((object) =>
    properties.map((property) => ({
      object,
      property,
      message: say(
        "test/no-disable",
        `${object}.${property} を書いた`,
        "止めたテストは何も守らない",
        "落ちる訳を直す。法則とコードが合わなければ docs/requirements.md でどちらが正しいかを確かめ、人に知らせる",
      ),
    })),
  );
}

/** XState の試験段階の API。保存は xstate/persist（src/server/room/usecase/saved.ts）で行う。 */
export const NO_DURABLE: RestrictedPath = {
  name: "xstate/durable",
  message: say(
    "server/no-durable",
    "試験段階の xstate/durable を読み込んだ",
    "試験段階の API は版ごとに変わり、保存したルームが読めなくなる",
    "保存は xstate/persist と src/server/room/usecase/saved.ts を使う",
  ),
};

/** 端末の状態を置くファイル（ルームの状態、端末の設定、遊び方のアニメとその再生）。増やすときはここに名前を足す。 */
export const ATOM_FILES = ["atoms", "device-atoms", "tutorial-atoms", "tutorial-playback-atoms"];
/** atom のファイルを読み込む書き方（`import * as atoms` だけはまとめて読み込んでよい）。 */
export const ATOM_IMPORTS = ATOM_FILES.flatMap((name) => [`**/client/${name}`, `./${name}`]);
/** atom を作る関数。端末の状態は ATOM_FILES のファイルにだけ置く。 */
const ATOMS_ONLY = say(
  "state/atom-files",
  "atom のファイルの外で atom を作る関数を読み込んだ",
  "端末の状態を決まったファイルに集め、テストを1か所で書く",
  `src/client の atom のファイル（${ATOM_FILES.map((name) => `${name}.ts`).join("、")}）に足し、使う側は \`import * as atoms\` で読んで jotai/react のフックに渡す（例: atoms.selectedChip）`,
);
const ATOM_MAKERS: RestrictedPath[] = [
  { name: "jotai", importNames: ["atom"], message: ATOMS_ONLY },
  { name: "jotai/vanilla", importNames: ["atom"], message: ATOMS_ONLY },
  ...["jotai/utils", "jotai/vanilla/utils", "jotai-family"].map((name) => ({ name, message: ATOMS_ONLY })),
];

/** src のどこでも読み込まないもの（テストの道具、試験段階の API、atom のファイルの外で atom を作る関数）。 */
export const SRC_RESTRICTED = [...TEST_TOOLS, NO_DURABLE, ...ATOM_MAKERS];

/** 進行のルール（XState）はサーバーのルーム（src/server/room）の中だけで動かす。端末は届いた局面を表示する。 */
export const SERVER_ONLY_XSTATE = {
  group: ["xstate", "xstate/*"],
  message: say(
    "server/xstate-only-room",
    "端末の層で xstate を読み込んだ",
    "進め方の決まりはサーバーのルーム（src/server/room）が持ち、端末は届いた局面を見せるだけにする",
    "届いた局面を atoms.phase から読む",
  ),
};

/**
 * ルームの層（src/server/room/）の向き。内側（domain ← workflow ← usecase ← service ← infra）は外側を読み込まない。
 * 外側を差し替えても（DO を別のものに、保存の形を別のものに）内側のルールとテストが変わらないようにするため。
 * `layers` はそのファイルから読み込めない層、`paths` は読み込めないパッケージ。overrides は規則の設定を置き換えるので、
 * src 全体の禁止（SRC_RESTRICTED）も一緒に渡す。
 */
export function roomLayer(layer: string, layers: string[], paths: RestrictedPath[] = [], inside = true): Override {
  const rule: ["error", unknown] = [
    "error",
    {
      paths: [...SRC_RESTRICTED, ...paths],
      patterns: [
        {
          group: layers.map((outer) => `../${outer}/*`),
          message: say(
            `layer/${layer}`,
            `${layer} が外側の層（${layers.join("、")}）を読み込んだ`,
            "外側（保存の形、Durable Object）を差し替えても、内側の決まりとテストが変わらないようにする",
            "要るものは引数で受け取る。外のものは src/server/room/service/ports.ts の RoomPorts の形で渡す",
          ),
        },
      ],
    },
  ];
  const rules: NonNullable<Override["rules"]> = { "eslint/no-restricted-imports": rule };
  if (inside) {
    rules["eslint/no-restricted-properties"] = ["error", NO_JSON_PARSE, ...INSIDE_IO_PROPERTIES];
    rules["eslint/no-restricted-globals"] = ["error", ...INSIDE_IO_GLOBALS];
  }
  return { files: [`src/server/room/${layer}/**`], rules };
}
