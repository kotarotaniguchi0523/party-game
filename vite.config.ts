import { cloudflare } from "@cloudflare/vite-plugin";
import { execFileSync } from "node:child_process";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { datasetsPlugin } from "./scripts/datasets-plugin.ts";

/** テストでモックを禁じる理由（lint の知らせに出る）。 */
const NO_MOCK =
  "モックは使わない。本物のモジュールと本物のデータで書き、外の境界（時計、ID、保存先、ソケット、描き手）だけ test/fakes.ts の偽物を渡す";
/** JS と TS（型、knip、React Doctor が見るもの）。 */
const SCRIPTS = "*.{ts,tsx,mts,cts,js,mjs,cjs}";

const NO_CALLS = "呼ばれた回数や引数ではなく、出力（返した値、送ったメッセージ、画面）を確かめる";

/** no-restricted-imports の paths の1つ。 */
type RestrictedPath = { name: string; message: string; importNames?: string[] };

/** 画面とサーバーのコードから読み込まないテストの道具（no-restricted-imports の paths）。 */
const TEST_TOOLS: RestrictedPath[] = ["vitest", "vite-plus/test", "@playwright/test", "fast-check"].map((name) => ({
  name,
  message: "テストの道具は test/ と e2e/ でだけ使う",
}));

/** XState の試験段階の API。保存は xstate/persist（src/server/room/usecase/saved.ts）で行う。 */
const NO_DURABLE: RestrictedPath = {
  name: "xstate/durable",
  message: "試験段階の xstate/durable は使わない。保存は xstate/persist と usecase/saved.ts",
};

/** 端末の状態を置くファイル（ルームの状態、端末の設定、遊び方のアニメとその再生）。増やすときはここに名前を足す。 */
const ATOM_FILES = ["atoms", "device-atoms", "tutorial-atoms", "tutorial-playback-atoms"];
/** atom のファイルを読み込む書き方（`import * as atoms` だけはまとめて読み込んでよい）。 */
const ATOM_IMPORTS = ATOM_FILES.flatMap((name) => [`**/client/${name}`, `./${name}`]);
/** atom を作る関数。端末の状態は ATOM_FILES のファイルにだけ置く。 */
const ATOMS_ONLY = `atom は src/client の atom のファイル（${ATOM_FILES.map((name) => `${name}.ts`).join("、")}）にだけ作る。使う側は \`import * as atoms\` で読み、jotai/react のフックに渡す`;
const ATOM_MAKERS: RestrictedPath[] = [
  { name: "jotai", importNames: ["atom"], message: ATOMS_ONLY },
  { name: "jotai/vanilla", importNames: ["atom"], message: ATOMS_ONLY },
  ...["jotai/utils", "jotai/vanilla/utils", "jotai-family"].map((name) => ({ name, message: ATOMS_ONLY })),
];

/** src のどこでも読み込まないもの（テストの道具、試験段階の API、atom のファイルの外で atom を作る関数）。 */
const SRC_RESTRICTED = [...TEST_TOOLS, NO_DURABLE, ...ATOM_MAKERS];

/** 進行のルール（XState）はサーバーのルーム（src/server/room）の中だけで動かす。端末は届いた局面を表示する。 */
const SERVER_ONLY_XSTATE = {
  group: ["xstate", "xstate/*"],
  message: "XState はサーバーのルーム（src/server/room）でだけ使う。端末は届いた局面を Jotai で表示する",
};

/**
 * ルームの層（src/server/room/）の向き。内側（domain ← workflow ← usecase ← service ← infra）は外側を読み込まない。
 * 外側を差し替えても（DO を別のものに、保存の形を別のものに）内側のルールとテストが変わらないようにするため。
 * `layers` はそのファイルから読み込めない層、`paths` は読み込めないパッケージ。overrides は規則の設定を置き換えるので、
 * src 全体の禁止（SRC_RESTRICTED）も一緒に渡す。
 */
function roomLayer(layer: string, layers: string[], paths: RestrictedPath[] = []) {
  const rule: ["error", unknown] = [
    "error",
    {
      paths: [...SRC_RESTRICTED, ...paths],
      patterns: [
        {
          group: layers.map((outer) => `../${outer}/*`),
          message: `${layer} は外側の層（${layers.join("、")}）を読み込まない（ルームの層の向き。vite.config.ts）`,
        },
      ],
    },
  ];
  return { files: [`src/server/room/${layer}/**`], rules: { "eslint/no-restricted-imports": rule } };
}

/**
 * 端末のビルドの ID（知らせの `build`）。Workers Builds のコミット、GitHub Actions のコミット、手元の Git の HEAD の順に読み、
 * どれもなければ dev。12 文字に切る（CI で上げる source map の名前と合わせる）。
 */
function buildId(): string {
  // 空の値（設定されていても中身がない）は、ないものとして次を読む
  const sha = [process.env.WORKERS_CI_COMMIT_SHA, process.env.GITHUB_SHA, gitHead()].find(Boolean) ?? "dev";
  return sha.slice(0, 12);
}

function gitHead(): string {
  try {
    return execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { encoding: "utf8", stdio: "pipe" }).trim();
  } catch {
    return "";
  }
}

export default defineConfig({
  plugins: [
    // 検査を通ったデータセットを virtual:datasets として Worker に埋め込む（画面からは読まない）
    datasetsPlugin(),
    // Worker の設定は cloudflare.config.ts から読む。Start のサーバー側（ssr）を Worker の中で動かす
    cloudflare({ viteEnvironment: { name: "ssr" } }),
    // 経路（router）やサーバー関数（serverFns）の設定を足すときは、vitest.config.ts の worker の層の tanstackStart() にも足す
    tanstackStart({
      prerender: { enabled: true },
      // *.server.ts のほかに、Worker でしか使わないモジュールも画面から読めないようにする
      importProtection: { client: { specifiers: ["cloudflare:workers", "virtual:datasets", "partyserver"] } },
    }),
    viteReact(),
  ],
  // 絵（src/assets）は小さくても data: URL にして CSS や JS に埋め込まない。CSS と PixiJS が同じファイルを指し、差し替えも絵だけで済むように
  build: { assetsInlineLimit: (file) => (file.includes("/src/assets/") ? false : undefined) },
  environments: {
    client: {
      // 端末の知らせに添えるビルドの ID（src/client/build-id.d.ts）。端末のビルドにだけ埋める
      define: { CLIENT_BUILD_ID: JSON.stringify(buildId()) },
      // source map は SOURCEMAP=1 のときだけ、JS から指さない形（hidden）で作る（CI が成果物にだけ上げ、本番には置かない）。
      // 作っても JS の中身と名前（ハッシュ）は変わらないので、CI の source map がデプロイした JS に合う
      build: { sourcemap: process.env.SOURCEMAP === "1" ? "hidden" : false },
    },
  },
  // 演出で初めて import() したときに開発サーバーが依存を作り直してページを読み込み直さないよう、先に用意しておく
  optimizeDeps: { include: ["pixi.js"] },
  // コミットのフック（.vite-hooks/pre-commit の `vp staged`）が、stage したファイルに合う段だけを上から1つずつ流す
  // （飛ばさない。落ちたら直す）。関数の段はファイルを受け取らず、全体を見る
  staged: {
    // 書式と lint（oxfmt、oxlint）。stage したファイルだけを見て、直せるものは直して stage し直す
    "*": "vp check --fix",
    // 型（tsrs）。1つのファイルの変更でほかのファイルが壊れることがあるので、全体を見る
    [`{${SCRIPTS},tsconfig.json,package.json}`]: () => "vp check --no-fmt --no-lint",
    // 使っていないファイル、export、依存（設定は knip.jsonc）。CI では流さず、ここだけで見る
    [`{${SCRIPTS},package.json,knip.jsonc,pnpm-workspace.yaml}`]: () => "knip --no-progress",
    // React Doctor は stage したファイルの分だけ（全体は CI で見る。外へは何も送らない）
    [`{${SCRIPTS},doctor.config.jsonc}`]: () => "pnpm run --silent doctor --staged",
    // GitHub Actions のワークフローと composite action（jactionlint。mise.toml で入れる）。
    // 規則は .github/jactionlint.yaml（いちばん厳しい組）。CI と同じく、知らせ（warn、info）でも止める（--strict-exit）。
    // GitHub に問い合わせる検査は CI だけで流す
    // stage したファイルは渡さず、リポジトリ全体を見る（設定のファイルをワークフローとして読ませない）
    ".github/**/*.{yml,yaml}": () => "jactionlint --strict-exit --format gcc",
    // stage した差分の壊し方だけ（作り置きの .mutator/ を使う）。45 秒で新しい壊し方を始めるのをやめ、残りは次に回す
    // （プッシュのときに流す）。生き残りが出たら止める（mutator.accepted.json で受け入れたものは数えない）
    "{src/**/*.ts,test/**/*.ts,mutator.config.json,mutator.accepted.json}": () =>
      "mutator --since HEAD --time-budget 45 --fail-on-survived",
  },
  fmt: {
    printWidth: 120,
    // 生成物（ルート表、Workers KV から取ってくるデータ）と、外の資料から写した文書は整えない
    ignorePatterns: ["src/routeTree.gen.ts", "src/data/**", ".spec/**", "docs/requirements.md", ".claude/**"],
  },
  // lint は oxlint。種類（categories）は nursery まで全部を誤りにし、
  // 外した規則と、設定を緩めた規則と、ファイルごとに外した規則には、ここに理由を書く
  lint: {
    ignorePatterns: ["src/routeTree.gen.ts", ".agents/**", ".claude/**"],
    options: { typeAware: true, typeCheck: true, reportUnusedDisableDirectives: "error" },
    // Vue と Next.js の規則は使っていない枠組みのものなので入れない。Vitest の規則はテストにだけかける（下の overrides）
    plugins: [
      "eslint",
      "typescript",
      "unicorn",
      "oxc",
      "react",
      "react-perf",
      "jsx-a11y",
      "import",
      "promise",
      "node",
      "jsdoc",
    ],
    jsPlugins: ["@tanstack/eslint-plugin-router"],
    categories: {
      correctness: "error",
      suspicious: "error",
      perf: "error",
      pedantic: "error",
      style: "error",
      restriction: "error",
      nursery: "error",
    },
    rules: {
      // TanStack Router の ESLint プラグイン（oxlint の JS プラグインとして動かす）。規則は全部入れる。ただし oxlint の JS プラグインには
      // 型情報（typescript-eslint の parserServices）が渡らないので、型情報の要る規則は入れない:
      // - router の prefer-structural-sharing: 何もせずに終わる
      // - @tanstack/eslint-plugin-start（0.1.0 で試し、依存に入れていない）の2つの規則: どのファイルでも例外を投げて lint が止まる
      "@tanstack/router/create-route-property-order": "error",
      "@tanstack/router/route-param-names": "error",
      "@tanstack/router/no-unselected-router-state": "error",

      // ---- 種類ごと有効にしたうえで、念のため名前でも有効にしておくもの ----
      "react/rules-of-hooks": "error",
      "react/exhaustive-deps": "error",
      // 型だけの import には type を付ける（Start はサーバーのコードが画面に混ざるため verbatimModuleSyntax を使わない）
      "typescript/consistent-type-imports": "error",

      // ---- 設定を付けて使うもの（いちばん厳しい設定から、今のコードの決まりに合うところまで） ----
      // TanStack Router の notFound()/redirect() と、Start が応答にする Response は投げてよい
      "typescript/only-throw-error": [
        "error",
        {
          allow: [
            { from: "package", package: "@tanstack/router-core", name: ["NotFoundError", "Redirect"] },
            { from: "lib", name: "Response" },
          ],
        },
      ],
      // XState v6 の `types<{}>()`（中身のないイベント）は書き方の決まり。空の interface は今までどおり禁じる
      "typescript/no-empty-object-type": ["error", { allowObjectTypes: "always" }],
      // React Aria の Radio と Switch は非推奨だが、RadioField/SwitchField に替えると DOM の形が変わり見た目に響く。移すときに外す
      "typescript/no-deprecated": [
        "error",
        { allow: [{ from: "package", package: "react-aria-components", name: ["Radio", "Switch"] }] },
      ],
      // default で残りをまとめて受ける switch は、それで網羅とみなす（局面や操作の一部だけを分ける switch が多い）
      "typescript/switch-exhaustiveness-check": ["error", { considerDefaultExhaustiveForUnions: true }],
      // `aria-disabled={isDisabled || undefined}` のように、false を「付けない」にする || は意図どおり
      "typescript/prefer-nullish-coalescing": ["error", { ignorePrimitives: { boolean: true } }],
      // memo(function Name() {}) の名前付き関数は、React の開発ツールに名前を出すため
      "eslint/prefer-arrow-callback": ["error", { allowNamedFunctions: true }],
      // 鎖の最後の then は値を返さなくてよい（void で投げっぱなしにする後片付け）
      "promise/always-return": ["error", { ignoreLastCallback: true }],
      // 読み込みの失敗だけを受ける then(ok, fail) を使う（effects/runner.ts。catch では再生の後片付けの例外まで受ける）
      "promise/catch-or-return": ["error", { allowThen: true }],
      // 宣言は1つの文に1つ
      "eslint/one-var": ["error", "never"],
      // 1行で書く if の後ろの1文は波括弧を省ける。2行以上にわたるものは必ず付ける
      "eslint/curly": ["error", "multi-line"],
      // 名前は2文字以上。数式の座標と大きさ（x、y、z、w、h）、比べる2つ（a、b）、数え上げ（i、j、n）、色の成分（r、g）、
      // 演出の進み具合（t、0〜1）、valibot の v、型の引数（T、K など大文字1つ）だけは1文字でよい
      "eslint/id-length": [
        "error",
        {
          min: 2,
          exceptions: ["x", "y", "z", "w", "h", "a", "b", "i", "j", "n", "r", "g", "t", "v", "_"],
          exceptionPatterns: ["^[A-Z]$"],
        },
      ],
      // 関数は function の宣言で書く。値として渡す小さな関数（アロー関数）はそのまま
      "eslint/func-style": ["error", "declaration", { allowArrowFunctions: true }],
      // 戻り値を捨てる void は文としてだけ使う（投げっぱなしの Promise）
      "eslint/no-void": ["error", { allowAsStatement: true }],
      // 関数の宣言は巻き上げられるので、使う場所より下に置いてよい（読む順に上から並べる）。変数とクラスと型は先に置く
      "eslint/no-use-before-define": ["error", { functions: false, classes: true, variables: true }],
      // import の { } の中は名前の順。文の並び（外のもの、中のもの）は分けて読みやすく置くので見ない
      "eslint/sort-imports": ["error", { ignoreDeclarationSort: true, ignoreCase: true }],
      // 同じモジュールの import は1つにまとめる。型だけの import type は分けて書く（下の consistent-type-specifier-style）
      "eslint/no-duplicate-imports": ["error", { allowSeparateTypeImports: true }],
      // 型だけの名前は import type { X } と分けて書く。{ type X } と中に書くと、型しか読まない import が
      // 実行時に残る（no-import-type-side-effects が止める書き方）とぶつかる
      "import/consistent-type-specifier-style": ["error", "prefer-top-level"],
      // まとめて読み込むのは、決まりのある3つだけ（atoms は `import * as atoms`、valibot は v、fast-check は fc）
      "import/no-namespace": ["error", { ignore: [...ATOM_IMPORTS, "valibot", "fast-check"] }],
      // case の { } は、中で宣言するときだけ付ける
      "unicorn/switch-case-braces": ["error", "avoid"],
      // 型は type で書く（interface は宣言のマージがあるので、合わせる相手がない限り使わない）
      "typescript/consistent-type-definitions": ["error", "type"],
      // `onPress={() => send(x)}` の短いアロー関数だけは void を返してよい。void を返すところに値を返す誤りは strict-void-return が見る
      "typescript/no-confusing-void-expression": ["error", { ignoreArrowShorthand: true }],
      // 空文字や「ない」を偽として扱う短い条件は使う（nullable な文字列と真偽値）。数とオブジェクトの和の型など、ほかは比べて書く
      "typescript/strict-boolean-expressions": ["error", { allowNullableBoolean: true, allowNullableString: true }],
      // public は付けない（書かなければ public）。private と protected は必ず書く
      "typescript/explicit-member-accessibility": ["error", { accessibility: "no-public" }],
      // 部品のファイルは部品の名前（PascalCase）、ほかは kebab-case。TanStack Router の経路のファイル（$code、__root）は決まりの名前
      "unicorn/filename-case": [
        "error",
        { cases: { kebabCase: true, pascalCase: true }, ignore: [String.raw`^__root\.tsx$`] },
      ],
      // JSX は .tsx にだけ書く
      "react/jsx-filename-extension": ["error", { extensions: [".tsx"] }],
      // 画面の部品は React Aria の部品で作る（フォーカス、押し方、読み上げを揃える）
      "react/forbid-elements": [
        "error",
        {
          forbid: ["button", "input", "select", "textarea", "a", "dialog"].map((element) => ({
            element,
            message: "React Aria の部品（Button、Input、Select、Link、Dialog）を使う",
          })),
        },
      ],
      // 画面のコードからテストと e2e の道具を読み込まない。src の中の決まり（atom の置き場所、XState の層）は下の overrides
      "eslint/no-restricted-imports": ["error", { paths: [...TEST_TOOLS, NO_DURABLE] }],
      // ブラウザのグローバルのうち、変数の書き忘れと見分けにくい名前（confusing-browser-globals）は globalThis や window から読む
      "eslint/no-restricted-globals": [
        "error",
        ...["event", "name", "length", "status", "parent", "top", "self", "close", "open", "find", "origin"].map(
          (name) => ({ name, message: `グローバルの ${name} は、変数の書き忘れと見分けにくい` }),
        ),
      ],
      // Durable Object の storage.transactionSync は、同期で書く決まりの API（Node の同期の入出力ではない）
      "node/no-sync": ["error", { ignores: ["transactionSync"] }],

      // export する関数には戻り値の型を書く。ただし TanStack Router のルーター（getRouter）と XState の機械（createRoomMachine）は、
      // 経路の木と機械の定義から推論される大きな型で、書き出せない（routeTree.gen.ts と RoomMachine は ReturnType で読む）
      "typescript/explicit-module-boundary-types": ["error", { allowedNames: ["getRouter", "createRoomMachine"] }],
      // ++ と -- は for の後ろの式（i++）でだけ使う。ほかは += 1 と書く（式の中の ++ は前と後で値が違う）
      "eslint/no-plusplus": ["error", { allowForLoopAfterthoughts: true }],
      // 分割代入にできる取り出しは分割代入で書く。ただし配列の要素をプロパティ（this.demo）へ入れる代入は、
      // unicorn/no-unreadable-array-destructuring（`[this.demo] = ...` を禁じる）とぶつかるので見ない
      "eslint/prefer-destructuring": [
        "error",
        { VariableDeclarator: { array: true, object: true }, AssignmentExpression: { array: false, object: true } },
      ],

      // await のない async 関数を禁じる規則は、型を見る typescript/require-await を使う。型を見ない eslint の版は、Promise を
      // 返す関数に async を付けさせる typescript/promise-function-async とぶつかる（await せずに Promise を返す async 関数を咎める）
      "eslint/require-await": "off",

      // ---- 長さと数の上限（今のコードの最大に合わせたもの。これより大きくしない） ----
      // atoms.ts（約 470 行）がいちばん長い
      "eslint/max-lines": ["error", { max: 500, skipBlankLines: true, skipComments: true }],
      // ルームの機械の定義（room-machine.ts の setup().createMachine）が1つの関数の中で最も長い
      "eslint/max-lines-per-function": ["error", { max: 200, skipBlankLines: true, skipComments: true }],
      // 1つの関数の文の数と分かれ道の数。超えるのはチップの山の置き方（chip-layout.ts の layoutPile）と、届いたメッセージの
      // 受け口（atoms.ts の receive）だけで、そこはその場で外して理由を書いた
      "eslint/max-statements": ["error", 65],
      // 描画の関数（effects/sound.ts の音の組み立て）の5つがいちばん多い
      "eslint/max-params": ["error", 5],
      "eslint/complexity": ["error", 20],
      "eslint/max-depth": ["error", 4],
      "eslint/max-nested-callbacks": ["error", 4],
      // ルームの画面（Room.tsx）が読み込むものがいちばん多い
      "import/max-dependencies": ["error", { max: 15 }],
      "react/jsx-max-depth": ["error", { max: 6 }],
      "unicorn/max-nested-calls": ["error", { max: 5 }],

      // ---- 外すもの（従うとコードが悪くなるか、ほかの規則や決めた方針とぶつかるか、振る舞いや見た目が変わる） ----
      // 新しい JSX 変換（tsconfig の jsx: react-jsx）では React を読み込まなくてよい（読み込むと使っていない import になる）
      "react/react-in-jsx-scope": "off",
      // 全引数を深く readonly にする型を要求し、ライブラリ（React、PixiJS、XState）の型とも合わない
      "typescript/prefer-readonly-parameter-types": "off",
      // 説明は日本語の1行で書き、引数と戻り値の型は TypeScript が持つ。@param/@returns を足すと同じことを2回書く
      "jsdoc/require-returns": "off",
      "jsdoc/require-param": "off",
      // 毎回の描画で作るオブジェクトや関数を禁じる。全部を useMemo/useCallback で包むことになり、
      // react-doctor も手でのメモ化を勧めない（ここは描き直しで困っていない）
      "react-perf/jsx-no-new-object-as-prop": "off",
      "react-perf/jsx-no-new-function-as-prop": "off",
      "react-perf/jsx-no-new-array-as-prop": "off",
      // as は検査した値（valibot、DOM の querySelector、CSS 変数を入れた style）を絞るときだけ使っている。型の守りに書き換えると実行時の検査が増える
      "typescript/no-unsafe-type-assertion": "off",
      // 戻り値の型は TypeScript が見る。React の effect の「早く return; して、後片付けの関数を返す」書き方を禁じてしまう
      "typescript/consistent-return": "off",
      // 古い ban-types は、no-empty-object-type・no-wrapper-object-types・no-unsafe-function-type に分かれている（上で設定）
      "typescript/ban-types": "off",
      // 状態（Jotai、XState の context）は書き換えずに新しいオブジェクトを作る。map の中の { ...x } はそのため
      "oxc/no-map-spread": "off",
      // CSS の値（"38px"、"1400ms"）の数の部分を読むので parseFloat が要る。Number() では NaN になる
      "unicorn/prefer-number-coercion": "off",
      // role="status" の <div> を <output> に替えさせる。<output> はフォームの計算結果の要素で、既定で inline になり見た目が変わる
      "jsx-a11y/prefer-tag-over-role": "off",
      // 座標や配色の調整値、テストの額など1回しか使わない数にまで名前を付けることになり、値と使う場所が離れる
      "eslint/no-magic-numbers": "off",
      // オブジェクトのキーの順は、JSON（保存、ログ、メッセージ）と画面の並びにそのまま出る。名前の順に並べ替えると出力が変わる
      "eslint/sort-keys": "off",
      // 三項演算子を禁じる。値を選ぶだけの式が let と if に分かれ、const にできなくなる
      "eslint/no-ternary": "off",
      // export を1つの文にまとめさせる（group-exports）、ファイルの最後に置かせる（exports-last）。
      // 宣言ごとの説明（JSDoc）と export が離れ、型と値を宣言のそばで読めなくなる
      "import/group-exports": "off",
      "import/exports-last": "off",
      // 名前付きの export を禁じる（no-named-export）と、export を1つだけのときに default にさせる（prefer-default-export）は、
      // 下の no-default-export（名前付きの export だけにする）とぶつかる
      "import/no-named-export": "off",
      "import/prefer-default-export": "off",
      // null はプロトコルの JSON と React で「ない」を表す
      "unicorn/no-null": "off",
      // 16進の数字を大文字にさせる。整形（oxfmt）は小文字に直すのでぶつかる
      "unicorn/number-literal-case": "off",
      // 投げっぱなしの非同期（void promise.then(...)）と、コールバックの API を包む new Promise を使う
      "promise/avoid-new": "off",
      // 古いランタイム向けに新しい構文を禁じる規則。Workers と対象のブラウザ（vite の build.target）はどれも使える
      "oxc/no-async-await": "off",
      "oxc/no-optional-chaining": "off",
      "oxc/no-rest-spread-properties": "off",
      // undefined を禁じて void 0 にさせる。no-void（文としてだけ使う）とぶつかり、XState の「何もしない」が書けない
      "eslint/no-undefined": "off",
      // switch に default を足させる。網羅した switch に default を足すと、union に値が増えたときの型の誤り
      // （switch-exhaustiveness-check）が出なくなる
      "eslint/default-case": "off",
      // ../ の import を禁じる。別名（paths）を Vite、Vitest、tsrs、knip と、oracle-gaps がリポジトリの直下に作る写しの全部に教えることになる
      "import/no-relative-parent-imports": "off",
      // 画面の文言を JSX に書くことを禁じる（多言語化のため）。日本語だけのアプリで、文言を定数に移すと画面の形と文言が離れる
      "react/jsx-no-literals": "off",
      // 部品をファイルに1つにさせる。1か所でしか使わない小さな部品（行、ボタン）まで別のファイルになり、読む場所が散らばる
      "react/no-multi-comp": "off",
      // React Aria の部品は className で見た目を付ける作り（plain CSS）。style はチームの色の CSS 変数を渡すのに要る
      "react/forbid-component-props": "off",
      // x! を x as T より勧める。下の no-non-null-assertion（! を使わない）とぶつかる
      "typescript/non-nullable-type-assertion-style": "off",
      // 関数ごとに戻り値の型を書かせる。export する関数（モジュールの境目）は explicit-module-boundary-types で書かせ、
      // 中のコールバックや小さな関数まで書くと、推論できる型を2回書くことになる
      "typescript/explicit-function-return-type": "off",
      // React Compiler が扱えない書き方（動的な import()）を知らせる。このアプリは React Compiler を使っていない
      "react/todo": "off",
      // コメントの先頭を大文字にさせる。説明はコードの名前（n、canvas、atoms）から始まることが多く、大文字にすると別の名前になる
      "eslint/capitalized-comments": "off",
      // Cloudflare Workers の型（HTMLRewriter の Element）が DOM の Element に混ざり、append(node) や before(node) が型で通らない
      "unicorn/prefer-dom-node-append": "off",
      "unicorn/prefer-modern-dom-apis": "off",
      // 三項演算子の入れ子（a ? x : b ? y : z）を禁じる。値を選ぶだけの式が let と if に分かれ、const にできなくなる（no-ternary と同じ）。
      // unicorn の版は入れ子を括弧で包めば1段まで許すが、整形（oxfmt）がその括弧を外すのでぶつかる
      "eslint/no-nested-ternary": "off",
      "unicorn/no-nested-ternary": "off",
      // noUncheckedIndexedAccess の下で、組み立てからあるとわかっている値（局面ごとの atoms、描いたあとの ref、querySelector、
      // 範囲の中の添字）を ! で取り出す。if と throw の守りに替えると、たどり着けない分岐が増え、ミューテーションの検査で生き残る。
      // テストでは、なければ TypeError で落ちてテストの失敗になる
      "typescript/no-non-null-assertion": "off",
      // 宣言のときに値を入れさせる。あとで入る値（後片付けの関数、タイマー）は undefined から始まり、
      // `= undefined` と書くと unicorn/no-useless-undefined とぶつかる
      "eslint/init-declarations": "off",
      // then を await に替えさせる。投げっぱなしの後片付け（void p.then(...)）と、読み込みの失敗だけを受ける then(ok, fail)
      // （effects/runner.ts）は、同期で返す関数（runEffect、React の useEffect）の中にあり、await するには async の即時関数で包むことになる
      "promise/prefer-await-to-then": "off",
      // 名前の分からないものを禁じる。TypeScript（typeCheck）が見るうえ、Workers の型（Env、RateLimit）や DOM の型を知らずに誤って出す
      "eslint/no-undef": "off",
    },
    overrides: [
      // ---- src の読み込みの決まり。後ろの override が同じ規則の設定を置き換えるので、広いものから順に置く ----
      // atom を作るのは src/client の atom のファイル（ATOM_FILES）だけ
      { files: ["src/**"], rules: { "eslint/no-restricted-imports": ["error", { paths: SRC_RESTRICTED }] } },
      {
        // 端末の層（と端末とサーバーで共有する src/shared）は XState を読み込まない
        files: ["src/client/**", "src/components/**", "src/routes/**", "src/shared/**", "src/router.tsx"],
        rules: {
          "eslint/no-restricted-imports": ["error", { paths: SRC_RESTRICTED, patterns: [SERVER_ONLY_XSTATE] }],
        },
      },
      {
        files: ATOM_FILES.map((name) => `src/client/${name}.ts`),
        rules: { "eslint/no-restricted-imports": ["error", { paths: TEST_TOOLS, patterns: [SERVER_ONLY_XSTATE] }] },
      },
      // ルームの層の向き（roomLayer）。domain は値の形と計算だけで、機械（XState）も知らない
      roomLayer(
        "domain",
        ["workflow", "usecase", "service", "infra"],
        ["xstate", "xstate/persist"].map((name) => ({
          name,
          message: "domain は機械（XState）を知らない。機械は workflow に置く",
        })),
      ),
      roomLayer("workflow", ["usecase", "service", "infra"]),
      roomLayer("usecase", ["service", "infra"]),
      // service は外のもの（保存先、接続、時計）を ports.ts の形でだけ受け取る。Workers と PartyServer は infra が持つ
      roomLayer(
        "service",
        ["infra"],
        ["cloudflare:workers", "partyserver", "virtual:datasets"].map((name) => ({
          name,
          message: "service は外のものを ports.ts の形で受け取る。Workers と PartyServer の本物は infra が持つ",
        })),
      ),
      {
        // 型を付けない JS（開発のときに手で流す scripts/render-assets.mjs）は TypeScript の型がなく、型を見る規則は全部の値に当たる
        files: ["**/*.mjs"],
        rules: {
          "typescript/no-unsafe-argument": "off",
          "typescript/no-unsafe-assignment": "off",
          "typescript/no-unsafe-call": "off",
          "typescript/no-unsafe-member-access": "off",
          "typescript/no-unsafe-return": "off",
        },
      },
      {
        // Node で動かす道具（scripts、設定ファイル、e2e）は、Node のモジュール、同期の入出力、環境変数、console、
        // 終わり方のコード、最上位の await を使う（コマンドとして流すもの）
        files: ["scripts/**", "*.config.ts", "e2e/**"],
        rules: {
          "import/no-nodejs-modules": "off",
          "node/no-sync": "off",
          "node/no-process-env": "off",
          "eslint/no-console": "off",
          "node/no-top-level-await": "off",
          "unicorn/no-process-exit": "off",
        },
      },
      {
        // 絵を描く道具は、Playwright のブラウザ（chromium）で SVG を描いて WebP にする
        files: ["scripts/render-assets.mjs"],
        rules: {
          "eslint/no-restricted-imports": [
            "error",
            {
              paths: ["vitest", "vite-plus/test"].map((name) => ({
                name,
                message: "scripts ではテストの道具を使わない",
              })),
            },
          ],
        },
      },
      {
        // 絵とスタイルの検査と、リポジトリの決まりの検査は Node で動き、リポジトリのファイルを読む
        files: ["test/assets.test.ts", "test/repo-rules.test.ts"],
        rules: { "import/no-nodejs-modules": "off", "node/no-sync": "off" },
      },
      {
        // TanStack Router の経路のファイルは、Route と、その画面の部品を同じファイルに置く決まり。読み込み直しは Router の
        // プラグインが経路ごとに扱うので、部品だけのファイルにしなくてよい
        files: ["src/routes/**", "src/router.tsx"],
        rules: { "react/only-export-components": "off" },
      },
      {
        // 設定ファイルと Worker の入口は、道具（Vite、Playwright、cf、Workers）が default export を読む
        files: ["*.config.ts", "e2e/playwright.config.ts", "src/server.ts", "test/worker/entry.ts"],
        rules: { "import/no-default-export": "off" },
      },
      {
        // 型の宣言だけのファイル（declare module と、vite/client の読み込み）は import も export も持たない
        files: ["**/*.d.ts"],
        rules: { "import/unambiguous": "off" },
      },
      // 構造化ログの出口。Workers Logs は console に出したオブジェクトを拾う
      { files: ["src/server/log.server.ts"], rules: { "eslint/no-console": "off" } },
      {
        // Vitest の規則はテストにだけかける（Playwright の e2e/ は Vitest ではない）
        files: ["test/**"],
        plugins: ["vitest"],
        rules: {
          // expect(値, 何を確かめているか) の2つ目の引数は、ループの中でどの入力が落ちたかを出すために使う
          "vitest/valid-expect": ["error", { maxArgs: 2 }],
          // 範囲を確かめる手助け（expectFills）の中で expect を呼ぶ
          "vitest/expect-expect": ["error", { assertFunctionNames: ["expect", "expectFills"] }],
          "vitest/padding-around-all": "error",
          "vitest/padding-around-expect-groups": "error",
          // メッセージと保存は JSON を通り、undefined のプロパティが消える。toStrictEqual は undefined のプロパティの有無まで比べ、同じ値で落ちる
          "vitest/prefer-strict-equal": "off",
          // expect.assertions は await の先で expect が呼ばれないことを見張るもの。テストはほとんど同期で、呼ばれない expect がない
          "vitest/prefer-expect-assertions": "off",
          "vitest/max-expects": ["error", { max: 7 }],
          // toBeTruthy / toBeFalsy は 1 や "" も通す弱い確かめ方になる。toBe(true) / toBe(false) で型まで確かめる
          "vitest/prefer-to-be-truthy": "off",
          "vitest/prefer-to-be-falsy": "off",
          "vitest/prefer-expect-resolves": "error",
          "vitest/prefer-called-times": "error",
          // 設定で globals を入れていないので、describe / it は vitest から読み込むしかない
          "vitest/no-importing-vitest-globals": "off",
          // 名前の元は関数とは限らない（valibot のスキーマ、モジュール）。関数をそのまま名前にすると vitest/valid-title が文字列を求めて落ちる
          "vitest/prefer-describe-function-title": "off",
          // 名前は BET、POST、LOG_LEVEL、RoomSearchSchema など、大文字で始まる名前をそのまま書く
          "vitest/prefer-lowercase-title": "off",
          "vitest/require-top-level-describe": "error",
          "vitest/no-hooks": "error",
          // テストごとの時間の上限は、Vitest の既定（vitest.config.ts の testTimeout）にまとめて任せる
          "vitest/require-test-timeout": "off",
          // it で揃える（describe の外も中も）
          "vitest/consistent-test-it": ["error", { fn: "it", withinDescribe: "it" }],
          // モデルのテストと保存のテストは、型のない値をわざと流す（@xstate/test の歩みの値、保存を JSON に通して戻した値）。
          // JSON に通すのは保存で消えるもの（undefined など）を消すためなので、structuredClone では代わらない
          "typescript/no-explicit-any": "off",
          "typescript/no-unsafe-argument": "off",
          "typescript/no-unsafe-assignment": "off",
          "typescript/no-unsafe-call": "off",
          "typescript/no-unsafe-member-access": "off",
          "typescript/no-unsafe-return": "off",
          "unicorn/prefer-structured-clone": "off",
          // 手助けの関数は、使う describe の中に置いて読みやすくする
          "unicorn/consistent-function-scoping": "off",
          // 性質のテスト（fast-check）は、作った入力によって確かめ方を分ける
          "vitest/no-conditional-in-test": "off",
          // ルームとの受け渡しは届いた順に1つずつ待つ
          "eslint/no-await-in-loop": "off",
          // ブラウザやランタイムの API の偽物（中身のないクラス、await しない async の関数）を置く
          "typescript/no-extraneous-class": "off",
          "eslint/max-classes-per-file": "off",
          "eslint/require-await": "off",
          "typescript/require-await": "off",
          // テストのファイルは1つの主題（RoomCore、atoms など）の確かめを describe ごとに並べるので、ファイルと describe の
          // 関数は長い。1つの確かめ（it）は AAA で短く保つ
          "eslint/max-lines": "off",
          "eslint/max-lines-per-function": "off",
          "eslint/max-statements": "off",
          // テストのファイルは本物のモジュールの、テストで使う export をまとめて読む
          "import/max-dependencies": "off",
          // テストの道具（vite-plus/test、fast-check）はここで使う。vitest は vite-plus/test から読む
          "eslint/no-restricted-imports": [
            "error",
            { paths: [{ name: "vitest", message: "vite-plus/test から読み込む" }] },
          ],
          // オラクルのモデル（room-model.ts）と判定は、ルームの操作の全部を1つの switch で分ける（本物の機械と同じ形）
          "eslint/complexity": ["error", 90],
          "eslint/max-params": ["error", 5],
          // describe と it でコールバックを2段使うので、そのぶん深くしてよい
          "eslint/max-nested-callbacks": ["error", 6],
          // ---- モックを使わない（古典派のテスト） ----
          // モジュールの差し替え、関数の偽物、スパイ、グローバルや時計の差し替えを禁じる。外の境界の偽物は test/fakes.ts に、
          // 本番が頼る形のまま書く。呼ばれた回数や引数を見る確かめもスパイなしでは意味がないので禁じる（出力を見る）
          "vitest/no-restricted-vi-methods": [
            "error",
            {
              mock: NO_MOCK,
              doMock: NO_MOCK,
              unmock: NO_MOCK,
              importMock: NO_MOCK,
              importActual: NO_MOCK,
              hoisted: NO_MOCK,
              mocked: NO_MOCK,
              fn: NO_MOCK,
              spyOn: NO_MOCK,
              stubGlobal: NO_MOCK,
              stubEnv: NO_MOCK,
              useFakeTimers: NO_MOCK,
              setSystemTime: NO_MOCK,
            },
          ],
          "vitest/no-restricted-matchers": [
            "error",
            {
              toHaveBeenCalled: NO_CALLS,
              toHaveBeenCalledOnce: NO_CALLS,
              toHaveBeenCalledTimes: NO_CALLS,
              toHaveBeenCalledWith: NO_CALLS,
              toHaveBeenCalledExactlyOnceWith: NO_CALLS,
              toHaveBeenLastCalledWith: NO_CALLS,
              toHaveBeenNthCalledWith: NO_CALLS,
              toHaveBeenCalledBefore: NO_CALLS,
              toHaveBeenCalledAfter: NO_CALLS,
              toHaveReturned: NO_CALLS,
              toHaveReturnedTimes: NO_CALLS,
              toHaveReturnedWith: NO_CALLS,
              toHaveLastReturnedWith: NO_CALLS,
              toHaveNthReturnedWith: NO_CALLS,
              toHaveResolved: NO_CALLS,
              toHaveResolvedTimes: NO_CALLS,
              toHaveResolvedWith: NO_CALLS,
            },
          ],
        },
      },
      {
        // e2e（Playwright）も同じく vi を使わない（Vitest の規則はかからないので、読み込みと vi のプロパティを名前で禁じる）。
        // 偽物にしてよいのはネットワークの境界（page.routeWebSocket、page.route）だけ
        files: ["e2e/**"],
        rules: {
          "eslint/no-restricted-imports": [
            "error",
            { paths: ["vitest", "vite-plus/test"].map((name) => ({ name, message: NO_MOCK })) },
          ],
          "eslint/no-restricted-properties": [
            "error",
            ...["mock", "doMock", "hoisted", "fn", "spyOn", "stubGlobal", "useFakeTimers"].map((property) => ({
              object: "vi",
              property,
              message: NO_MOCK,
            })),
            // 決まった時間は待たない。画面に見えるもの（局面の見出し、残り時間）を待つ
            {
              property: "waitForTimeout",
              message: "決まった時間は待たず、画面に見えるものを waitFor() か expect で待つ",
            },
          ],
          // Playwright のテストの関数（test、test.describe）は長い
          "eslint/max-lines-per-function": "off",
        },
      },
      {
        // Page Object（e2e/pages）は画面の探し方と操作だけを持ち、確かめない（expect はテストに書く）
        files: ["e2e/pages/**"],
        rules: {
          "eslint/no-restricted-imports": [
            "error",
            {
              paths: [
                ...["vitest", "vite-plus/test"].map((name) => ({ name, message: NO_MOCK })),
                {
                  name: "@playwright/test",
                  allowTypeImports: true,
                  message: "Page Object は確かめない。expect はテストに書く（型だけは読み込んでよい）",
                },
              ],
              patterns: [
                {
                  group: ["../fixtures", "../fixtures.ts"],
                  message: "Page Object は確かめない。expect はテストに書く",
                },
              ],
            },
          ],
        },
      },
      {
        // 外の境界の偽物（test/fakes.ts）は、本物のコード（src）を型だけ読み込む（偽物はルールを持たない）。
        // オラクルの同じ決まり（本物は駆動の中で import() する）は、この規則が import() も止めるので test/repo-rules.test.ts で見る
        files: ["test/fakes.ts"],
        rules: {
          "eslint/no-restricted-imports": [
            "error",
            {
              paths: [{ name: "vitest", message: "vite-plus/test から読み込む" }],
              patterns: [
                { group: ["../src/**"], allowTypeImports: true, message: "偽物は本物のコードを型だけ読み込む" },
              ],
            },
          ],
        },
      },
      {
        // オラクル（@tanstack/oracles）は oracleProperty(...) を呼んでテストを登録する（it と同じ役目）。オラクルのファイルは
        // テストを oracleProperty でだけ登録する決まり（ふつうの it は抜けの検査で数えない）なので、it と同じく直下で呼んでよい。
        // そのほかの直下の呼び出しは今までどおり禁じる
        files: ["test/oracles/**"],
        plugins: ["vitest"],
        rules: { "vitest/require-hook": ["error", { allowedFunctionCalls: ["oracleProperty"] }] },
      },
      {
        // オラクルの履歴の1歩（Intent）の a〜d は、操作の種類ごとに相手、ワード、額などへ読み替える番号の置き場所。
        // どれかの意味の名前を付けると、ほかの操作で読み違える
        files: ["test/oracles/room-model.ts"],
        rules: {
          "eslint/id-length": [
            "error",
            {
              min: 2,
              exceptions: ["x", "y", "z", "w", "h", "a", "b", "c", "d", "i", "j", "n", "r", "g", "t", "v", "_"],
              exceptionPatterns: ["^[A-Z]$"],
            },
          ],
        },
      },
    ],
  },
});
