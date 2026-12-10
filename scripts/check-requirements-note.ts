/**
 * 要件（docs/requirements.md）を変えた PR は、冒頭の注記に、決めた日と人の行を足す。CI の requirements のジョブが流す:
 *   node scripts/check-requirements-note.ts [比べる元。既定は origin/main]
 * 注記の行の形: `- 2026-12-08 谷口さんが決定: 司会者はルームに1人`
 */
import { execFileSync } from "node:child_process";
import { say } from "../lint/say.ts";

/** git を流して標準出力を返す。失敗したら投げる。 */
export type Git = (...args: string[]) => string;

const FILE = "docs/requirements.md";
const NOTE = /^\s*-\s*\d{4}-\d{2}-\d{2}\s+\S+が決定[:：]\s*\S/u;

/** 最初の「## 」より前（題と冒頭の注記）。 */
const headOf = (text: string) => text.slice(0, Math.max(0, text.search(/^## /mu)));

/** `ref` の時点の要件の中身。その時点にファイルがなければ空。 */
function requirementsAt(git: Git, ref: string): string {
  return git("ls-tree", "--name-only", ref, "--", FILE).trim() === "" ? "" : git("show", `${ref}:${FILE}`);
}

/** 要件を変えたのに注記の行を足していなければ、CI に出す文。問題がなければ undefined。 */
export function requirementsNoteError(base: string, git: Git): string | undefined {
  let changed: string;
  try {
    changed = git("diff", "--name-only", `${base}...HEAD`, "--", FILE);
  } catch {
    return `::error::${say(
      "req/change-note",
      `比べる元（${base}）と HEAD の共通の祖先が読めず、要件を変えたかどうか確かめられない`,
      "浅い clone では main の履歴がなく、確かめないまま通すと注記のない変更が入る",
      "actions/checkout に fetch-depth: 0 を付けるか、git fetch origin main で元を取ってから流す",
    )}`;
  }
  if (changed.trim() === "") return undefined;
  const before = new Set(headOf(requirementsAt(git, base)).split("\n"));
  const added = headOf(requirementsAt(git, "HEAD"))
    .split("\n")
    .filter((line) => !before.has(line) && NOTE.test(line));
  if (added.length > 0) return undefined;
  return `::error file=${FILE},line=1::${say(
    "req/change-note",
    `${FILE} を変えたのに、冒頭の注記に決めた日と人の行を足していない`,
    "要件は外の文書の写しで、変えるのは決定があったときだけ",
    "冒頭に「- 2026-12-08 谷口さんが決定: …」の形の行を足す。決定がなければ変更を戻す",
  )}`;
}

/** 本物の git。 */
const runGit: Git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

if (import.meta.main) {
  const error = requirementsNoteError(process.argv[2] ?? "origin/main", runGit);
  if (error !== undefined) {
    console.log(error);
    process.exitCode = 1;
  }
}
