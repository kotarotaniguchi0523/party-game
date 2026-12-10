import { describe, expect, it } from "vite-plus/test";
import { checkBash, checkCloudflareTool, checkEdit, docsToRead, editedText } from "../../scripts/agent-guard.ts";

/** 外す行の頭（この文字のまま書くと、このファイルが外す行を持つことになる）。 */
const OFF = ["oxlint", "disable-next-line"].join("-");

const idOf = (verdict: string | undefined) => /^\[(?<id>[^\]]+)\]/u.exec(verdict ?? "")?.groups?.id;

describe("エージェントのフック: コマンド", () => {
  it.for([
    ["pnpm exec cf deploy", "ops/no-prod-deploy"],
    ["cd x && cf deploy --prebuilt", "ops/no-prod-deploy"],
    ["pnpm deploy", "ops/no-prod-deploy"],
    ["vp run deploy", "ops/no-prod-deploy"],
    ["pnpm deploy:staging", "ops/staging-on-request"],
    ["pnpm exec cf deploy --prebuilt --mode staging", "ops/staging-on-request"],
    ["pnpm exec cf secret put KEY", "ops/secrets-on-request"],
    ["cf kv key delete foo", "ops/kv-delete-on-request"],
    ["cf workers delete party-game", "ops/config-as-code"],
    ["npx wrangler whoami", "ops/no-wrangler"],
    ["cf kv key get fit-redesign-cache", "ops/other-resources"],
    ["git commit --no-verify -m x", "ops/no-skip-hooks"],
    ["git commit -n -m x", "ops/no-skip-hooks"],
    ["git config core.hooksPath /dev/null", "ops/no-skip-hooks"],
    ["node scripts/lint-lock.ts", "meta/lint-config-lock"],
    ["pnpm lint-lock", "meta/lint-config-lock"],
    ["echo {} > lint/config-lock.json", "meta/lint-config-lock"],
    ["sed -i 's/approvedBy: null/approvedBy: \"me\"/' lint/approvals.ts", "meta/approval-by-agent"],
    [`sed -i '1i // ${OFF} no-console' src/x.ts`, "meta/no-disable"],
    ["curl -X POST https://api.cloudflare.com/client/v4/accounts", "ops/config-as-code"],
  ] satisfies [string, string][])("%s は止める（%s）", ([command, id]) => {
    // Act
    const verdict = checkBash(command);

    // Assert
    expect(idOf(verdict)).toBe(id);
  });

  it.for([
    "pnpm exec cf workers types",
    "pnpm exec cf deploy --prebuilt --dry-run",
    "pnpm exec cf deploy --prebuilt --dry-run --mode staging",
    "cf observability tail --worker party-game",
    "pnpm exec vp run build",
    "cf kv key list --namespace party-game-datasets",
    "cat lint/config-lock.json",
    `grep -rn ${OFF} src`,
    "git commit -m 'note the cf deploy rule'",
    "git log --oneline",
  ])("%s は通す", (command) => {
    // Act
    const verdict = checkBash(command);

    // Assert
    expect(verdict).toBeUndefined();
  });
});

describe("エージェントのフック: 編集", () => {
  it("lint/config-lock.json の編集は止める", () => {
    // Act
    const verdict = checkEdit("lint/config-lock.json", "{}", "{ }");

    // Assert
    expect(idOf(verdict)).toBe("meta/lint-config-lock");
  });

  it("承認を書く編集は止め、頼む行を足す編集は通す", () => {
    // Arrange
    const before = "export const config = [];\n  approvedBy: string | null;\n";
    const request = `${before}{ change: "x", reason: "y", approvedBy: null, approvedAt: null }\n`;
    const approve = request.replace("approvedBy: null", 'approvedBy: "taniguchi"');

    // Act
    const requested = checkEdit("lint/approvals.ts", before, request);
    const approved = checkEdit("lint/approvals.ts", request, approve);

    // Assert
    expect(requested).toBeUndefined();
    expect(idOf(approved)).toBe("meta/approval-by-agent");
  });

  it("承認の行のない外す行を足す編集は止め、もとからある外す行はそのまま通す", () => {
    // Arrange
    const plain = "export const a = 1;\n";
    const disabled = `// ${OFF} eslint/no-console\nconsole.log(1);\n`;

    // Act
    const added = checkEdit("src/new-file.ts", plain, `${plain}${disabled}`);
    const kept = checkEdit("src/new-file.ts", disabled, `${disabled}${plain}`);

    // Assert
    expect(idOf(added)).toBe("meta/no-disable");
    expect(kept).toBeUndefined();
  });

  it("Edit と MultiEdit は、いまの中身に置き換えを当てて読む", () => {
    // Act
    const one = editedText("Edit", { old_string: "a", new_string: "b" }, "a a");
    const all = editedText("Edit", { old_string: "a", new_string: "$&b", replace_all: true }, "a a");
    const multi = editedText(
      "MultiEdit",
      {
        edits: [
          { old_string: "a", new_string: "b" },
          { old_string: "b", new_string: "c" },
        ],
      },
      "a",
    );
    const write = editedText("Write", { content: "new" }, "old");

    // Assert
    expect([one, all, multi, write]).toEqual(["b a", "$&b $&b", "c", "new"]);
  });
});

describe("エージェントのフック: Cloudflare の道具と資料", () => {
  it.for([
    ["mcp__Cloudflare_API_MCP_Server__search", { query: "workers" }, undefined],
    ["mcp__Cloudflare_API_MCP_Server__execute", { code: "await api.get('/accounts')" }, undefined],
    ["mcp__Cloudflare_API_MCP_Server__execute", { code: "fetch(u, { method: 'DELETE' })" }, "ops/config-as-code"],
    ["mcp__Cloudflare_API_MCP_Server__d1_studio", { sql: "DROP TABLE x" }, "ops/config-as-code"],
    ["mcp__Cloudflare_API_MCP_Server__usage_alert", {}, "ops/config-as-code"],
    ["mcp__Cloudflare_API_MCP_Server__execute", { code: "api.get('/workers/fit-redesign')" }, "ops/other-resources"],
  ] as const)("%s %j", ([tool, input, id]) => {
    // Act
    const verdict = checkCloudflareTool(tool, input);

    // Assert
    expect(idOf(verdict)).toBe(id);
  });

  it("古い版と混ざりやすい依存の資料は、そのセッションで1回だけ知らせる", () => {
    // Arrange
    const text = 'import { setup } from "xstate";\nimport { Application } from "pixi.js";\n';

    // Act
    const first = docsToRead(text, []);
    const again = docsToRead(text, first);

    // Assert
    expect(first).toHaveLength(2);
    expect(again).toEqual([]);
  });
});
