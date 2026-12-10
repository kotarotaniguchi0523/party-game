/**
 * lint を外す行（disables）と、lint の設定を緩める変更（config）の承認。
 * エージェントは approvedBy と approvedAt を null にした「頼む行」だけを足せる。承認の2つは人が書く
 * （CI の approvals が、エージェントのコミットで承認が書かれたら落とし、承認待ちが残っていても落とす）。
 */
export type Approval = {
  /** なぜ外すか（コードで直せない訳）。 */
  reason: string;
  /** 承認した人。頼んでいるあいだは null。 */
  approvedBy: string | null;
  /** 承認した日（YYYY-MM-DD）。頼んでいるあいだは null。 */
  approvedAt: string | null;
};

/** 1つの `oxlint-disable` の行の、1つの規則。同じファイルで同じ規則を2回外すなら2行書く。 */
export type DisableApproval = Approval & { file: string; rule: string };

/** lint の設定（lint/config.ts）を緩める変更。lint/config-lock.json にある形からの差。 */
export type ConfigApproval = Approval & { change: string };

export const disables: DisableApproval[] = [
  {
    file: "e2e/flows/tutorial.spec.ts",
    rule: "eslint/no-await-in-loop",
    reason: "画面の操作は1回ずつ押して進んだのを見てから次を押す。並べると押す順が決まらない",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "e2e/flows/tutorial.spec.ts",
    rule: "eslint/no-await-in-loop",
    reason: "上と同じループで、進んだ表示を待つ",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "e2e/party.ts",
    rule: "eslint/no-await-in-loop",
    reason: "設定の選択を1つずつ順に押す。並べて押すとどちらが効くか決まらない",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "lint/party.ts",
    rule: "import/no-default-export",
    reason: "oxlint は jsPlugins を default export で読む（名前つきの export では読み込めない）",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "scripts/render-assets.mjs",
    rule: "no-await-in-loop",
    reason: "1つのブラウザのページを使い回して SVG を1枚ずつ描くので、順に待つ",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "scripts/render-assets.mjs",
    rule: "unicorn/consistent-function-scoping",
    reason: "page.evaluate の中はブラウザで動くので、外のスコープの関数を使えない",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "src/client.tsx",
    rule: "eslint/no-console",
    reason: "境界が受けた例外を React の既定と同じくコンソールに出す（開発中に元の例外を読むため）",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "src/client/chip-layout.ts",
    rule: "eslint/no-bitwise",
    reason: "FNV-1a は 32 ビット整数の排他的論理和そのもので、ビット演算が式になる",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "src/client/chip-layout.ts",
    rule: "unicorn/prefer-code-point",
    reason: "UTF-16 の単位ごとに混ぜる。codePointAt にするとサロゲートペアで値が変わり、チップの置き場所が今と変わる",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "src/client/chip-layout.ts",
    rule: "eslint/no-bitwise",
    reason: "FNV-1a の結果の下と上の 16 ビットを取り出す",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "src/client/effects/stage.ts",
    rule: "unicorn/prefer-global-this",
    reason: "PixiJS の resizeTo は Window を受け、globalThis の型は Window にならない",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "src/client/effects/winner.ts",
    rule: "unicorn/no-array-fill-with-reference-type",
    reason: "PixiJS の Graphics#fill（塗り）で、配列の fill ではない（規則の誤検知）",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "src/components/ConfirmDialog.tsx",
    rule: "jsx-a11y/no-autofocus",
    reason: "取り消せない操作の確認で、開いたら安全な「やめる」にフォーカスを置く（Enter で実行させない）",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "src/components/Lobby.tsx",
    rule: "jsx-a11y/no-autofocus",
    reason: "本人が開いたニックネーム変更のダイアログで、入力欄へフォーカスを移す",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "src/components/MemberFields.tsx",
    rule: "jsx-a11y/no-autofocus",
    reason: "autoFocus を呼ぶ側（ニックネーム変更のダイアログ）から受けて渡すだけ",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "src/datasets.d.ts",
    rule: "typescript/consistent-type-imports",
    reason: "宣言ファイルの中では相対パスの import 文が使えない（TS2439）ので、型の import() で読む",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "src/routes/__root.tsx",
    rule: "unicorn/text-encoding-identifier-case",
    reason: "HTML の charset の値 utf-8 で、Node のエンコーディング名（utf8）の規則は当てはまらない",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "src/server/room/domain/room.ts",
    rule: "unicorn/prefer-spread",
    reason:
      "文字（コードポイント）ごとに分けるのを Array.from で書く。文字列の ... は typescript/no-misused-spread が止める",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "src/shared/text.ts",
    rule: "typescript/no-unnecessary-condition",
    reason: "JSON.stringify は undefined や関数で undefined を返すが、型は string なので規則が要らない条件とみなす",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "src/start.ts",
    rule: "node/callback-return",
    reason: "Start のミドルウェアの next は結果を返す関数で、Node のコールバックではない（返す前にログを書く）",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "test/common.test.ts",
    rule: "typescript/only-throw-error",
    reason: "経路の notFound と redirect は Error でないものを投げる（Start の約束）ので、それを試す",
    approvedBy: null,
    approvedAt: null,
  },
  {
    file: "test/oracles/room-model.ts",
    rule: "unicorn/prefer-spread",
    reason: "本番の uniqueName と同じく Array.from で文字ごとに分ける",
    approvedBy: null,
    approvedAt: null,
  },
];

export const config: ConfigApproval[] = [
  {
    change: 'rules["party/disable-pending"]: "warn" で足した',
    reason:
      "承認を待つ外す行は、手元の lint では知らせ（warn）にとどめて作業を止めない。main へ入るのは CI の approvals が承認を確かめてから",
    approvedBy: null,
    approvedAt: null,
  },
];
