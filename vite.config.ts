import { cloudflare } from "@cloudflare/vite-plugin";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { datasetsPlugin } from "./scripts/datasets-plugin.ts";

/** テストでモックを禁じる理由（lint の知らせに出る）。 */
const NO_MOCK =
  "モックは使わない。本物のモジュールと本物のデータで書き、外の境界だけ test/fakes.ts の偽物を渡す（docs/testing.md）";
const NO_CALLS = "呼ばれた回数や引数ではなく、出力（返した値、送ったメッセージ、画面）を確かめる（docs/testing.md）";

export default defineConfig({
  plugins: [
    // 検査を通ったデータセットを virtual:datasets として Worker に埋め込む（画面からは読まない）
    datasetsPlugin(),
    // Worker の設定は cloudflare.config.ts から読む。Start のサーバー側（ssr）を Worker の中で動かす
    cloudflare({ viteEnvironment: { name: "ssr" } }),
    tanstackStart({
      prerender: { enabled: true },
      // *.server.ts のほかに、Worker でしか使わないモジュールも画面から読めないようにする
      importProtection: { client: { specifiers: ["cloudflare:workers", "virtual:datasets", "partyserver"] } },
    }),
    viteReact(),
  ],
  // 絵（src/assets）は小さくても data: URL にして CSS や JS に埋め込まない。CSS と PixiJS が同じファイルを指し、差し替えも絵だけで済むように
  build: { assetsInlineLimit: (file) => (file.includes("/src/assets/") ? false : undefined) },
  // 演出で初めて import() したときに開発サーバーが依存を作り直してページを読み込み直さないよう、先に用意しておく
  optimizeDeps: { include: ["pixi.js"] },
  fmt: {
    printWidth: 120,
    // 生成物（ルート表、Workers KV から取ってくるデータ）と、外の資料から写した文書は整えない
    ignorePatterns: [
      "src/routeTree.gen.ts",
      "src/data/**",
      ".spec/**",
      "docs/design-doc.md",
      "docs/requirements.md",
      // 外から入れた Skill はそのまま置く
      ".agents/**",
      ".claude/**",
      "skills-lock.json",
    ],
  },
  // lint は oxlint。規則の考え方は README の「静的検査」に書いた。外した規則には、ここに理由を書く
  lint: {
    ignorePatterns: ["src/routeTree.gen.ts", ".agents/**", ".claude/**"],
    options: { typeAware: true, typeCheck: true, reportUnusedDisableDirectives: "error" },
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
    categories: { correctness: "error", suspicious: "error", perf: "error", pedantic: "error", style: "error" },
    rules: {
      // TanStack Router の ESLint プラグイン（oxlint の JS プラグインとして動かす）
      "@tanstack/router/create-route-property-order": "error",
      "@tanstack/router/route-param-names": "error",
      // 1.163 で増えた no-unselected-router-state と prefer-structural-sharing は、出てから日が浅く
      // （pnpm の minimumReleaseAge に掛かる）まだ入れていない。上げるときに次のように扱う:
      // no-unselected-router-state は入れる（oxlint で動くことは確かめた）。prefer-structural-sharing は入れない。
      // 型情報（typescript-eslint の parserServices）がないと何もせずに終わる規則で、oxlint の JS プラグインには型情報が渡らない

      // ---- 種類ごと有効にしたうえで、念のため名前でも有効にしておくもの ----
      "react/rules-of-hooks": "error",
      "react/exhaustive-deps": "error",
      // 型だけの import には type を付ける（Start はサーバーのコードが画面に混ざるため verbatimModuleSyntax を使わない）
      "typescript/consistent-type-imports": "error",

      // ---- restriction（機能を禁じる種類）は全部は入れず、害のある書き方を禁じるものだけ選ぶ ----
      "eslint/no-alert": "error",
      "eslint/no-eq-null": "error",
      "eslint/no-implicit-globals": "error",
      "eslint/no-param-reassign": "error",
      "eslint/no-proto": "error",
      "eslint/no-regex-spaces": "error",
      "eslint/no-sequences": "error",
      "eslint/no-var": "error",
      "eslint/unicode-bom": "error",
      "import/no-amd": "error",
      "import/no-commonjs": "error",
      "import/no-cycle": "error",
      "import/no-dynamic-require": "error",
      "import/no-webpack-loader-syntax": "error",
      "jsdoc/check-access": "error",
      "jsdoc/empty-tags": "error",
      "node/handle-callback-err": "error",
      "node/no-new-require": "error",
      "node/no-path-concat": "error",
      "oxc/bad-bitwise-operator": "error",
      "oxc/no-const-enum": "error",
      "promise/catch-or-return": ["error", { allowThen: true }],
      "promise/spec-only": "error",
      "react/no-clone-element": "error",
      "react/no-danger": "error",
      "react/no-react-children": "error",
      "react/no-unknown-property": "error",
      "react/prefer-function-component": "error",
      "typescript/no-dynamic-delete": "error",
      "typescript/no-explicit-any": "error",
      "typescript/no-import-type-side-effects": "error",
      "typescript/no-namespace": "error",
      "typescript/no-require-imports": "error",
      "typescript/no-var-requires": "error",
      "typescript/prefer-literal-enum-member": "error",
      "typescript/use-unknown-in-catch-callback-variable": "error",
      "unicorn/no-abusive-eslint-disable": "error",
      "unicorn/no-anonymous-default-export": "error",
      "unicorn/no-document-cookie": "error",
      "unicorn/no-length-as-slice-end": "error",
      "unicorn/no-magic-array-flat-depth": "error",
      "unicorn/prefer-modern-math-apis": "error",
      "unicorn/prefer-node-protocol": "error",

      // ---- 設定を変えて使うもの ----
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

      // ---- 外すもの（従うとコードが悪くなるか、決めた方針とぶつかる） ----
      // 新しい JSX 変換（tsconfig の jsx: react-jsx）では React を読み込まなくてよい
      "react/react-in-jsx-scope": "off",
      // 全引数を深く readonly にする型を要求し、ライブラリの型とも合わない
      "typescript/prefer-readonly-parameter-types": "off",
      // 説明は日本語の1行で書き、引数と戻り値の型は TypeScript が持つ。@param/@returns を足すと同じことを2回書く
      "jsdoc/require-returns": "off",
      "jsdoc/require-param": "off",
      // 毎回の描画で作るオブジェクトや関数を禁じる。全部を useMemo/useCallback で包むことになり、
      // react-doctor も手でのメモ化を勧めない（ここは描き直しで困っていない）
      "react-perf/jsx-no-new-object-as-prop": "off",
      "react-perf/jsx-no-new-function-as-prop": "off",
      "react-perf/jsx-no-new-array-as-prop": "off",
      // 長さと数の上限は、画面の部品やルールの関数を無理に割ることになる。複雑さは react-doctor でも見る
      "eslint/max-lines-per-function": "off",
      "eslint/max-lines": "off",
      "eslint/max-statements": "off",
      "eslint/max-params": "off",
      "import/max-dependencies": "off",
      "react/jsx-max-depth": "off",
      "unicorn/max-nested-calls": "off",
      // 行の後ろの短い注記を禁じる
      "eslint/no-inline-comments": "off",
      // `onPress={() => send(x)}` を `{ send(x); }` に書き換えさせるだけ。void を返すところに値を返す誤りは strict-void-return が見る
      "typescript/no-confusing-void-expression": "off",
      // as は検査した値（valibot、DOM の querySelector、CSS 変数を入れた style）を絞るときだけ使っている。型の守りに書き換えると実行時の検査が増える
      "typescript/no-unsafe-type-assertion": "off",
      // 空文字や 0 を偽として扱う条件を、長い比較に書き換えさせる。null と undefined は strict と noUncheckedIndexedAccess が見る
      "typescript/strict-boolean-expressions": "off",
      // 戻り値の型は TypeScript が見る。React の effect の「早く return; して、後片付けの関数を返す」書き方を禁じてしまう
      "typescript/consistent-return": "off",
      // XState の遷移で「何もしない」を `return undefined` とはっきり書く
      "unicorn/no-useless-undefined": "off",
      // 古い ban-types は、no-empty-object-type・no-wrapper-object-types・no-unsafe-function-type に分かれている（上で設定）
      "typescript/ban-types": "off",
      // 状態（Jotai、XState の context）は書き換えずに新しいオブジェクトを作る。map の中の { ...x } はそのため
      "oxc/no-map-spread": "off",
      // CSS の値（"38px"、"1400ms"）の数の部分を読むので parseFloat が要る。Number() では NaN になる
      "unicorn/prefer-number-coercion": "off",
      // role="status" の <div> を <output> に替えさせる。<output> はフォームの計算結果の要素で、既定で inline になり見た目が変わる
      "jsx-a11y/prefer-tag-over-role": "off",
      // Cloudflare Workers の型（HTMLRewriter の Element）が DOM の Element に混ざり、append(node) や before(node) が型で通らない
      "unicorn/prefer-dom-node-append": "off",
      "unicorn/prefer-modern-dom-apis": "off",

      // ---- style のうち、書き方の好みを1つに決めるだけで誤りを見つけないもの（oxfmt とこれまでの書き方に合わせる） ----
      "eslint/no-magic-numbers": "off",
      "eslint/one-var": "off",
      "eslint/sort-keys": "off",
      "eslint/sort-imports": "off",
      "eslint/id-length": "off",
      "eslint/curly": "off",
      "eslint/no-ternary": "off",
      "eslint/no-nested-ternary": "off",
      "unicorn/no-nested-ternary": "off",
      "eslint/func-style": "off",
      "eslint/capitalized-comments": "off",
      "eslint/prefer-destructuring": "off",
      "eslint/init-declarations": "off",
      "eslint/no-continue": "off",
      "eslint/prefer-named-capture-group": "off",
      "import/no-named-export": "off",
      "import/prefer-default-export": "off",
      "import/group-exports": "off",
      "import/exports-last": "off",
      "import/consistent-type-specifier-style": "off",
      // atoms は `import * as atoms` で読む決まり
      "import/no-namespace": "off",
      // scripts と設定ファイルは Node で動く
      "import/no-nodejs-modules": "off",
      "node/no-sync": "off",
      // null はプロトコルの JSON と React で「ない」を表す
      "unicorn/no-null": "off",
      "unicorn/switch-case-braces": "off",
      "unicorn/numeric-separators-style": "off",
      "unicorn/number-literal-case": "off",
      "unicorn/no-await-expression-member": "off",
      // 部品のファイルは部品の名前（PascalCase）にする
      "unicorn/filename-case": "off",
      "typescript/consistent-type-definitions": "off",
      // 投げっぱなしの非同期（void promise.then(...)）と、コールバックの API を包む new Promise を使う
      "promise/prefer-await-to-then": "off",
      "promise/avoid-new": "off",
    },
    overrides: [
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
        // Vitest の規則はテストにだけかける（Playwright の e2e/ は Vitest ではない）
        files: ["test/**"],
        plugins: ["vitest"],
        rules: {
          // テストの書き方そのもの（空行の位置、expect の数、toBe(true) を toBeTruthy にするなど）を決める規則。
          // toBeTruthy は toBe(true) より弱い確かめ方になる
          // expect(値, 何を確かめているか) の2つ目の引数は、ループの中でどの入力が落ちたかを出すために使う
          "vitest/valid-expect": ["error", { maxArgs: 2 }],
          "vitest/padding-around-all": "off",
          "vitest/padding-around-expect-groups": "off",
          "vitest/prefer-strict-equal": "off",
          "vitest/prefer-expect-assertions": "off",
          "vitest/max-expects": "off",
          "vitest/prefer-to-be-truthy": "off",
          "vitest/prefer-to-be-falsy": "off",
          "vitest/prefer-expect-resolves": "off",
          "vitest/prefer-called-times": "off",
          // グローバルを使わず、vitest から読み込む
          "vitest/no-importing-vitest-globals": "off",
          "vitest/prefer-describe-function-title": "off",
          "vitest/prefer-lowercase-title": "off",
          "vitest/require-top-level-describe": "off",
          "vitest/no-hooks": "off",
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
          // ---- モックを使わない（古典派のテスト。docs/testing.md の「モックを使わない」） ----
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
    ],
  },
});
