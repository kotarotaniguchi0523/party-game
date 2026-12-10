/**
 * lint の設定のうち、ファイルごとの決まり（oxlint の overrides）。後ろの override が同じ規則の設定を置き換えるので、
 * 広いものから順に置く。
 */
import {
  ATOM_FILES,
  CONFUSING_GLOBALS,
  DIRECT_IO,
  NO_CALLS,
  NO_JSON_PARSE,
  NO_MOCK,
  noSkip,
  roomLayer,
  SERVER_ONLY_XSTATE,
  SRC_RESTRICTED,
  TEST_TOOLS,
} from "./messages.ts";
import type { ViteUserConfig } from "vite-plus";
import { say } from "./say.ts";

export const overrides: NonNullable<NonNullable<ViteUserConfig["lint"]>["overrides"]> = [
  // ---- src の読み込みの決まり。後ろの override が同じ規則の設定を置き換えるので、広いものから順に置く ----
  // atom を作るのは src/client の atom のファイル（ATOM_FILES）だけ
  {
    files: ["src/**"],
    rules: {
      "eslint/no-restricted-imports": ["error", { paths: SRC_RESTRICTED }],
      "eslint/no-restricted-properties": ["error", NO_JSON_PARSE],
      "party/no-react-state": "error",
      "party/hooks-file": "error",
      "party/no-atom-set-in-effect": "error",
      "party/one-store": "error",
      "party/no-class": "error",
      "party/no-loading-flag": "error",
    },
  },
  {
    // 画面の部品は外の仕組みを直接使わず、押したときの非同期の処理は transition か form の action に乗せる
    files: ["src/components/**", "src/routes/**"],
    rules: {
      "eslint/no-restricted-globals": ["error", ...CONFUSING_GLOBALS, ...DIRECT_IO],
      "party/async-in-transition": "error",
      "party/form-action": "error",
      "party/song-title": "error",
    },
  },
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
      message: say(
        "layer/domain",
        `domain が ${name} を読み込んだ`,
        "domain は値の形と計算だけを持ち、機械を差し替えても変わらないようにする",
        "機械は src/server/room/workflow に置く",
      ),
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
      message: say(
        "layer/service",
        `service が ${name} を読み込んだ`,
        "Workers と PartyServer を差し替えても service のテストが変わらないようにする",
        "外のものは src/server/room/service/ports.ts の RoomPorts の形で受け取る。本物は infra が持つ",
      ),
    })),
    false,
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
            message: say(
              "code/test-tools",
              "scripts でテストの道具を読み込んだ",
              "絵を描く道具は手で流すもので、テストではない",
              "ブラウザは playwright の chromium を使う",
            ),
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
      // テストを止めない（アプリの effect.skip() は対象にしない）
      "eslint/no-restricted-properties": [
        "error",
        ...noSkip(["it", "test", "describe"], ["skip", "only", "todo", "fails", "skipIf", "runIf"]),
      ],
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
        {
          paths: [
            {
              name: "vitest",
              message: say(
                "test/vite-plus",
                "vitest から読み込んだ",
                "Vite+ が版をそろえた vitest を同梱している",
                "vite-plus/test から読み込む",
              ),
            },
          ],
        },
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
        ...noSkip(["test", "test.describe"], ["skip", "only", "fixme", "fail"]),
        // 決まった時間は待たない。画面に見えるもの（局面の見出し、残り時間）を待つ
        {
          property: "waitForTimeout",
          message: say(
            "test/no-fixed-wait",
            "決まった時間を待った",
            "遅い端末では落ち、速い端末では無駄に待つ",
            "画面に見えるもの（局面の見出し、残り時間）を waitFor() か expect で待つ",
          ),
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
              message: say(
                "test/page-object",
                "Page Object で @playwright/test の値を読み込んだ",
                "Page Object は画面の探し方と操作だけを持ち、確かめるのはテストにする",
                "expect はテストに書く。型だけは import type で読み込んでよい",
              ),
            },
          ],
          patterns: [
            {
              group: ["../fixtures", "../fixtures.ts"],
              message: say(
                "test/page-object",
                "Page Object で fixtures を読み込んだ",
                "Page Object は画面の探し方と操作だけを持ち、確かめるのはテストにする",
                "expect はテストに書く",
              ),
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
          paths: [
            {
              name: "vitest",
              message: say(
                "test/vite-plus",
                "vitest から読み込んだ",
                "Vite+ が版をそろえた vitest を同梱している",
                "vite-plus/test から読み込む",
              ),
            },
          ],
          patterns: [
            {
              group: ["../src/**"],
              allowTypeImports: true,
              message: say(
                "test/fakes-types-only",
                "偽物（test/fakes.ts）が本物のコードの値を読み込んだ",
                "偽物が本物の決まりを使うと、本物が壊れても偽物が同じように壊れて気づけない",
                "本物のコードは import type で型だけ読み込む",
              ),
            },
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
];
