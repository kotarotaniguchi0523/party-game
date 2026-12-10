/**
 * lint の設定（vite.config.ts が oxlint に渡すもの）を、鍵（lint/config-lock.json）と比べる。緩める変更はどれも落とす。
 * 強める変更は通る（鍵を作り直すまで、プッシュのフックが知らせを出す）。
 */
import { describe, expect, it } from "vite-plus/test";
import { loosenings, snapshot } from "../../lint/lock.ts";
import { readText } from "../../scripts/repo-files.ts";
import viteConfig from "../../vite.config.ts";
import { explain } from "./rule.ts";

const locked = snapshot(JSON.parse(readText("lint/config-lock.json")));
// lint/config.ts の export ではなく、じっさいに oxlint へ渡る形を読む（vite.config.ts で足したり上書きしたりしても見える）
const current = snapshot(viteConfig.lint);

describe("lint の設定の鍵", () => {
  it("lint の設定を緩めない", () => {
    // Act
    const loose = loosenings(locked, current).map((each) => `${each.key}: ${each.detail}`);

    // Assert
    expect(
      loose,
      explain({
        id: "meta/lint-config-lock",
        what: "lint の設定を lint/config-lock.json より緩めた",
        why: "緩めた決まりはそこから誰も確かめない",
        instead: "設定を戻し、コードを直して規則に合わせる。どうしても直せなければ、緩めずに訳と案を人に知らせる",
      }),
    ).toEqual([]);
  });
});
