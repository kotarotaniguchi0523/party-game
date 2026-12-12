/**
 * lint の設定（oxlint）。vite.config.ts の lint に渡す。緩める変更は lint/config-lock.json と突き合わせて止める
 * （test/meta/config-lock.test.ts）。
 */
import type { ViteUserConfig } from "vite-plus";
import { ATOM_IMPORTS, CONFUSING_GLOBALS, NO_DURABLE, TEST_TOOLS } from "./messages.ts";
import { say } from "./say.ts";
import { overrides } from "./overrides.ts";

// lint は oxlint。種類（categories）は nursery まで全部を誤りにし、
// 外した規則と、設定を緩めた規則と、ファイルごとに外した規則には、ここに理由を書く
export const lint: NonNullable<ViteUserConfig["lint"]> = {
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
  // lint/party.ts はこのリポジトリだけの規則（端末の状態、lint を外さないことなど）
  jsPlugins: ["@tanstack/eslint-plugin-router", "./lint/party.ts"],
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

    // lint を外す行は lint/allowed-disables.ts の1行だけ。disable-pending は何も知らせない（鍵が名前を持つので残す）
    "party/no-disable": "error",
    "party/disable-pending": "warn",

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
    // テンプレート文字列に undefined と null を入れない（画面や読み上げに「undefined」と出る）。ないときに出すものを ?? で書く
    "typescript/restrict-template-expressions": ["error", { allowNullish: false }],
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
        forbid: ["button", "input", "select", "textarea", "a", "dialog", "form"].map((element) => ({
          element,
          message: say(
            "ui/react-aria",
            `<${element}> を書いた`,
            "フォーカス、押し方、読み上げを React Aria にそろえる",
            "react-aria-components の部品（Button、Input、Select、Link、Dialog、Form）を使う（例: src/components/SoftButton.tsx）",
          ),
        })),
      },
    ],
    // 画面のコードからテストと e2e の道具を読み込まない。src の中の決まり（atom の置き場所、XState の層）は下の overrides
    "eslint/no-restricted-imports": ["error", { paths: [...TEST_TOOLS, NO_DURABLE] }],
    // ブラウザのグローバルのうち、変数の書き忘れと見分けにくい名前（confusing-browser-globals）は globalThis や window から読む
    "eslint/no-restricted-globals": ["error", ...CONFUSING_GLOBALS],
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
  overrides,
};
