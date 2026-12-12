/**
 * 鍵（lint/config-lock.json）を守るスクリプトを、使い捨てのリポジトリで流す。
 * 強めるだけの鍵の変更はエージェントでも通し、緩める変更は止める。
 */
import { describe, expect, it } from "vite-plus/test";
import { readText } from "../scripts/repo-files.ts";
import { readIn, runScript, scratchRepo } from "../scripts/scratch-repo.ts";

const LOCK = "lint/config-lock.json";
const lock = JSON.parse(readText(LOCK)) as { rules: Record<string, unknown> };
const AGENT = "test\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n";

const withRules = (rules: Record<string, unknown>) =>
  `${JSON.stringify({ ...lock, rules: { ...lock.rules, ...rules } })}\n`;

/** 鍵を `text` に変えるエージェントのコミットを、コミットのフックに通す。 */
function commitGuard(text: string) {
  const dir = scratchRepo({ [LOCK]: withRules({}) }, { [LOCK]: text, message: AGENT });
  return runScript(dir, "scripts/check-lint-guard.ts", ["commit", "message"]);
}

describe("鍵の守り: エージェントのコミット", () => {
  it("鍵を強めるだけの変更は通す", () => {
    // Act
    const run = commitGuard(withRules({ "party/strict-test": "error" }));

    // Assert
    expect(run).toEqual({ status: 0, stderr: "" });
  });

  it.for([
    ["規則を外す", withRules({ "@tanstack/router/route-param-names": "off" })],
    ["読めない鍵", "{"],
  ] satisfies [string, string][])("鍵を緩める変更は止める（%s）", ([, text]) => {
    // Act
    const run = commitGuard(text);

    // Assert
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("meta/lint-config-lock");
  });
});

describe("鍵を作り直すスクリプト", () => {
  it("いまの設定が鍵より緩ければ、鍵を作り直さない", () => {
    // Arrange
    const stricter = withRules({ "party/strict-test": "error" });
    const dir = scratchRepo({ [LOCK]: stricter });

    // Act
    const run = runScript(dir, "scripts/lint-lock.ts");

    // Assert
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("meta/lint-config-lock");
    expect(readIn(dir, LOCK)).toBe(stricter);
  });
});
