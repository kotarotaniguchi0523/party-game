/**
 * lint の設定（vite.config.ts が oxlint に渡すもの）を、鍵（lint/config-lock.json）と比べる。緩める変更は人の承認（lint/approvals.ts の config）がいる。
 * 強める変更は通る（鍵を作り直すまで、CI の approvals が知らせを出す）。
 */
import { describe, expect, it } from "vite-plus/test";
import { config } from "../../lint/approvals.ts";
import { loosenings, snapshot, uncovered } from "../../lint/lock.ts";
import { readText } from "../../scripts/repo-files.ts";
import viteConfig from "../../vite.config.ts";
import { explain } from "./rule.ts";

const locked = snapshot(JSON.parse(readText("lint/config-lock.json")));
// lint/config.ts の export ではなく、じっさいに oxlint へ渡る形を読む（vite.config.ts で足したり上書きしたりしても見える）
const current = snapshot(viteConfig.lint);

describe("lint の設定の鍵", () => {
  it("lint の設定を、人の承認なしに緩めない", () => {
    // Arrange
    const approved = config.filter((entry) => entry.approvedBy !== null && entry.approvedAt !== null);

    // Act
    const loose = uncovered(loosenings(locked, current), approved).map((each) => `${each.key}: ${each.detail}`);

    // Assert
    expect(
      loose,
      explain({
        id: "meta/lint-config-lock",
        what: "lint の設定を lint/config-lock.json より緩めた",
        why: "決まりを緩めるかどうかは人が決める",
        instead:
          "コードを直して規則に合わせる。どうしても緩めるなら lint/approvals.ts の config に change（一覧の key を含める）と reason を書き、approvedBy と approvedAt を null にして人に承認を頼む",
      }),
    ).toEqual([]);
  });
});
