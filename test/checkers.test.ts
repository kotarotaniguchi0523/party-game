/**
 * 検査の道具（lint/lock.ts、lint/directives.ts、scripts/check-requirements-note.ts）が、緩めた所や外す行や注記を
 * 正しく見つけるか。リポジトリそのものを確かめる決まりのテスト（test/meta）とは分け、小さな入力で振る舞いを確かめる。
 */
import { describe, expect, it } from "vite-plus/test";
import { directivesIn } from "../lint/directives.ts";
import { loosenings, snapshot } from "../lint/lock.ts";
import { requirementsNoteError } from "../scripts/check-requirements-note.ts";
import { FakeGit } from "./fakes.ts";

describe("緩めた所の見つけ方（lint/lock.ts）", () => {
  const RULE = "eslint/no-restricted-imports";
  const strict = ["error", { paths: [{ name: "react", importNames: ["useState"] }] }];
  const keys = (was: object, now: object) => loosenings(snapshot(was), snapshot(now)).map((each) => each.key);

  it("足した上書きが、上書きする元の禁じる一覧を空にしたら、緩めたと挙げる", () => {
    // Arrange
    const before = { rules: { [RULE]: strict }, overrides: [] };
    const after = {
      rules: { [RULE]: strict },
      overrides: [{ files: ["src/components/**"], rules: { [RULE]: ["error", { paths: [] }] } }],
    };

    // Act
    const found = keys(before, after);

    // Assert
    expect(found).toEqual([`overrides[["src/components/**"]].rules["${RULE}"]`]);
  });

  it("足した上書きで error より弱めたら、1か所として挙げる", () => {
    // Arrange
    const before = { rules: { [RULE]: strict }, overrides: [] };
    const after = { rules: { [RULE]: strict }, overrides: [{ files: ["src/**"], rules: { [RULE]: "warn" } }] };

    // Act
    const found = keys(before, after);

    // Assert
    expect(found).toEqual([`overrides[["src/**"]].rules["${RULE}"]`]);
  });

  it("足した上書きが、元の禁じる一覧に足すだけなら挙げない", () => {
    // Arrange
    const before = { rules: { [RULE]: strict }, overrides: [] };
    const wider = ["error", { paths: [{ name: "react", importNames: ["useState"] }, { name: "jotai" }] }];
    const after = {
      rules: { [RULE]: strict },
      overrides: [{ files: ["src/components/**"], rules: { [RULE]: wider } }],
    };

    // Act
    const found = keys(before, after);

    // Assert
    expect(found).toEqual([]);
  });

  it("前の上書きが同じファイルにかかりうるなら、その上書きとも比べる（かからない上書きとは比べない）", () => {
    // Arrange
    const base = ["error", { paths: [{ name: "react" }] }];
    const earlier = [
      { files: ["src/**"], rules: { [RULE]: ["error", { paths: [{ name: "react" }, { name: "jotai" }] }] } },
      { files: ["test/**"], rules: { [RULE]: ["error", { paths: [{ name: "vitest" }] }] } },
    ];
    const before = { rules: { [RULE]: base }, overrides: earlier };
    const inside = {
      rules: { [RULE]: base },
      overrides: [...earlier, { files: ["src/components/**"], rules: { [RULE]: base } }],
    };
    const apart = { rules: { [RULE]: base }, overrides: [...earlier, { files: ["e2e/**"], rules: { [RULE]: base } }] };

    // Act
    const found = keys(before, inside);
    const notFound = keys(before, apart);

    // Assert
    expect(found).toEqual([`overrides[["src/components/**"]].rules["${RULE}"]`]);
    expect(notFound).toEqual([]);
  });

  it("同じ規則を持ち、同じファイルにかかりうる上書きの順を入れ替えたら挙げる", () => {
    // Arrange
    const wide = { files: ["src/**"], rules: { [RULE]: ["error", { paths: [{ name: "react" }] }] } };
    const narrow = { files: ["src/components/**"], rules: { [RULE]: strict } };
    const apart = { files: ["test/**"], rules: { [RULE]: strict } };
    const other = { files: ["src/routes/**"], rules: { "eslint/no-console": "error" } };

    // Act
    const swapped = keys({ overrides: [wide, narrow] }, { overrides: [narrow, wide] });
    const swappedApart = keys({ overrides: [wide, apart] }, { overrides: [apart, wide] });
    const swappedOther = keys({ overrides: [wide, other] }, { overrides: [other, wide] });
    const kept = keys({ overrides: [wide, narrow] }, { overrides: [wide, narrow] });

    // Assert
    expect(swapped).toEqual(['overrides.order[["src/**"] ["src/components/**"]]']);
    expect([swappedApart, swappedOther, kept]).toEqual([[], [], []]);
  });
});

describe("外す行の読み方", () => {
  const OFF = ["oxlint", "disable"].join("-");

  it("複数行のコメントでも、規則の名前と次の行へ続く理由を読む", () => {
    // Arrange
    const text = `const a = 1;\n/* ${OFF} eslint/no-console,\n * eslint/no-alert -- 1行目の理由\n * 2行目の理由 */\n`;

    // Act
    const found = directivesIn(text);

    // Assert
    expect(found).toEqual([
      { line: 2, rule: "eslint/no-console", reason: "1行目の理由 2行目の理由" },
      { line: 2, rule: "eslint/no-alert", reason: "1行目の理由 2行目の理由" },
    ]);
  });

  it("1行の外す行は、これまでどおり名前と理由を読む", () => {
    // Act
    const found = directivesIn(`// ${OFF}-next-line eslint/no-console -- 理由\n`);

    // Assert
    expect(found).toEqual([{ line: 1, rule: "eslint/no-console", reason: "理由" }]);
  });
});

describe("要件の注記の検査（scripts/check-requirements-note.ts）", () => {
  const body = "## 1. 遊び方\n- ルームを作成\n";
  const note = "- 2026-12-10 谷口さんが決定: 司会者はルームに1人\n";
  const idOf = (error: string | undefined) => /\[(?<id>[^\]]+)\]/u.exec(error ?? "")?.groups?.id;

  it.for([
    ["要件を変えていない", `# 要件\n${body}`, `# 要件\n${body}`, undefined],
    ["注記の行を足して変えた", `# 要件\n${body}`, `# 要件\n${note}${body}x\n`, undefined],
    ["注記の行を足さずに変えた", `# 要件\n${body}`, `# 要件\n${body}x\n`, "req/change-note"],
    ["元になかった要件を、注記つきで足した", undefined, `# 要件\n${note}${body}`, undefined],
    ["元になかった要件を、注記なしで足した", undefined, `# 要件\n${body}`, "req/change-note"],
    ["要件を消した", `# 要件\n${body}`, undefined, "req/change-note"],
  ] as const)("%s", ([, before, after, id]) => {
    // Arrange
    const git = new FakeGit({ "origin/main": before, HEAD: after });

    // Act
    const error = requirementsNoteError("origin/main", git.run);

    // Assert
    expect(idOf(error)).toBe(id);
  });

  it("比べる元が読めない（浅い clone）ときは、落ちずに取り方を文で出す", () => {
    // Arrange
    const git = new FakeGit({ HEAD: `# 要件\n${body}` });

    // Act
    const error = requirementsNoteError("origin/main", git.run);

    // Assert
    expect(error).toMatch(/^::error::\[req\/change-note\] 比べる元（origin\/main）.*fetch-depth: 0/u);
  });
});
