/**
 * エージェントのコミットが lint の守りを変えていないかを見る。CI では流さず、Git のフックだけが流す:
 *   node scripts/check-lint-guard.ts commit <メッセージのファイル>（.vite-hooks/commit-msg）
 *   node scripts/check-lint-guard.ts push <比べる元>（.vite-hooks/pre-push）
 * - Claude と書いた Co-Authored-By のあるコミットが、lint/config-lock.json を緩めたら落とす（強めるだけなら通す）
 * - 同じコミットが lint/allowed-disables.ts に行を足したり変えたりしたら落とす（初めて作るのと、行を消すのは通す）
 * - lint の設定を鍵より強めていたら、鍵を作り直すよう知らせる（落とさない）
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { AllowedDisable } from "../lint/allowed-disables.ts";
import { lint } from "../lint/config.ts";
import { loosenings, snapshot } from "../lint/lock.ts";
import { say } from "../lint/say.ts";

const ALLOWED = "lint/allowed-disables.ts";
const LOCK = "lint/config-lock.json";
const [mode = "", base] = process.argv.slice(2);
const AGENT = /^co-authored-by:\s*claude\b/imu;

function git(...args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" });
}

function error(file: string, message: string): void {
  process.exitCode = 1;
  console.error(`${file}:1: ${message}`);
}

/** コミット（":" なら stage した中身）。`parent` はその前（":" なら HEAD）。 */
type Commit = { commit: string; parent: string; changed: string[] };

/** そのコミットより前に、ファイルがあったことがあるか（消してから作り直すのも、作り直しとして見る）。 */
function existedBefore(parent: string, file: string): boolean {
  try {
    return git("rev-list", "-1", parent, "--", file).trim() !== "";
  } catch {
    return false;
  }
}

function show(commit: string, file: string): string {
  return execFileSync("git", ["show", commit === ":" ? `:${file}` : `${commit}:${file}`], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
}

/** 鍵を緩めた所。読めなければ、鍵そのものを緩めたものとして挙げる。 */
function lockLoosenings(parent: string, commit: string): string[] {
  try {
    const before = snapshot(JSON.parse(show(parent, LOCK)));
    return loosenings(before, snapshot(JSON.parse(show(commit, LOCK)))).map((each) => each.key);
  } catch {
    return [LOCK];
  }
}

/** あるコミットの lint/allowed-disables.ts の行（なければ空）。 */
async function allowedAt(commit: string, dir: string): Promise<string[]> {
  let text: string;
  try {
    text = show(commit, ALLOWED);
  } catch {
    return [];
  }
  const file = path.join(dir, `${commit.replaceAll(/[^\w]/gu, "_")}.ts`);
  writeFileSync(file, text);
  const { ALLOWED_DISABLES } = (await import(pathToFileURL(file).href)) as { ALLOWED_DISABLES: AllowedDisable[] };
  return ALLOWED_DISABLES.map((entry) => JSON.stringify(entry, Object.keys(entry).toSorted()));
}

/** `after` にあって `before` にない行（同じ行が2つあれば2回数える）。 */
function addedEntries(before: readonly string[], after: readonly string[]): string[] {
  const left = [...before];
  return after.filter((entry) => {
    const at = left.indexOf(entry);
    if (at === -1) return true;
    left.splice(at, 1);
    return false;
  });
}

/** Claude と書いた Co-Authored-By のあるコミット。 */
function agentCommits(from: string): Commit[] {
  return git("rev-list", "--no-merges", "--reverse", `${from}..HEAD`)
    .split("\n")
    .filter((commit) => commit !== "" && AGENT.test(git("log", "-1", "--format=%B", commit)))
    .map((commit) => ({
      commit,
      parent: `${commit}^`,
      changed: git("diff-tree", "--no-commit-id", "-r", "--name-only", "--root", commit).split("\n"),
    }));
}

/** 作るコミット（stage した中身）を、それが Claude と書いたコミットなら見る。 */
function stagedCommit(messageFile: string): Commit[] {
  if (!AGENT.test(readFileSync(messageFile, "utf8"))) return [];
  return [{ commit: ":", parent: "HEAD", changed: git("diff", "--cached", "--name-only").split("\n") }];
}

async function checkCommits(commits: readonly Commit[]): Promise<void> {
  const dir = mkdtempSync(path.join(tmpdir(), "lint-guard-"));
  // 読むたびに別のファイルに書いて import するので、まとめて読む
  const additions = await Promise.all(
    commits.map(async ({ commit, parent, changed }) =>
      changed.includes(ALLOWED) && existedBefore(parent, ALLOWED)
        ? addedEntries(await allowedAt(parent, dir), await allowedAt(commit, dir))
        : [],
    ),
  );
  for (const [index, { commit, parent, changed }] of commits.entries()) {
    const short = commit === ":" ? "（いま作るもの）" : commit.slice(0, 12);
    const loose = changed.includes(LOCK) && existedBefore(parent, LOCK) ? lockLoosenings(parent, commit) : [];
    if (loose.length > 0) {
      error(
        LOCK,
        say(
          "meta/lint-config-lock",
          `エージェントのコミット ${short} が ${LOCK} を緩めた（${loose.join("、")}）`,
          "鍵を緩めれば lint の設定を黙って緩められる",
          "コミットから鍵の変更を外す。設定を緩めずにコードを直す",
        ),
      );
    }
    for (const entry of additions[index] ?? []) {
      error(
        ALLOWED,
        say(
          "meta/no-disable",
          `エージェントのコミット ${short} が lint を外してよい行を足したか変えた: ${entry}`,
          "外した決まりはそこから誰も確かめない",
          "コミットからその変更を外し、コードを直して規則に合わせる。どうしても直せなければ、外さずに訳と案を人に知らせる",
        ),
      );
    }
  }
}

function checkLockFresh(): void {
  const locked = snapshot(JSON.parse(readFileSync(LOCK, "utf8")));
  const tightened = loosenings(snapshot(lint), locked);
  if (tightened.length === 0) return;
  console.error(
    `${LOCK}:1: 知らせ: ${say(
      "meta/lint-config-lock-stale",
      `lint の設定を鍵より強めた（${tightened.map((each) => each.key).join("、")}）`,
      "鍵が前の弱い設定のままだと、あとで強めた所を黙って戻せる",
      "pnpm lint-lock で鍵を作り直す",
    )}`,
  );
}

if (mode === "commit" && base !== undefined) {
  await checkCommits(stagedCommit(base));
} else if (mode === "push" && base !== undefined) {
  await checkCommits(agentCommits(base));
  checkLockFresh();
} else {
  error("scripts/check-lint-guard.ts", "使い方: check-lint-guard.ts commit <メッセージのファイル> | push <比べる元>");
}
