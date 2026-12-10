/**
 * 要件（docs/requirements.md）を変えた PR は、冒頭の注記に、決めた日と人の行を足す。CI の requirements のジョブが流す:
 *   node scripts/check-requirements-note.ts [比べる元。既定は origin/main]
 * 注記の行の形: `- 2026-12-08 谷口さんが決定: 司会者はルームに1人`
 */
import { execFileSync } from "node:child_process";
import { say } from "../lint/say.ts";

const FILE = "docs/requirements.md";
const NOTE = /^\s*-\s*\d{4}-\d{2}-\d{2}\s+\S+が決定[:：]\s*\S/u;
const base = process.argv[2] ?? "origin/main";

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" });

/** 最初の「## 」より前（題と冒頭の注記）。 */
const headOf = (text: string) => text.slice(0, Math.max(0, text.search(/^## /mu)));

if (git("diff", "--name-only", `${base}...HEAD`, "--", FILE).trim() !== "") {
  const before = new Set(headOf(git("show", `${base}:${FILE}`)).split("\n"));
  const added = headOf(git("show", `HEAD:${FILE}`))
    .split("\n")
    .filter((line) => !before.has(line) && NOTE.test(line));
  if (added.length === 0) {
    console.log(
      `::error file=${FILE},line=1::${say(
        "req/change-note",
        `${FILE} を変えたのに、冒頭の注記に決めた日と人の行を足していない`,
        "要件は外の文書の写しで、変えるのは決定があったときだけ",
        "冒頭に「- 2026-12-08 谷口さんが決定: …」の形の行を足す。決定がなければ変更を戻す",
      )}`,
    );
    process.exitCode = 1;
  }
}
