/**
 * lint を外す行と lint の設定を緩める変更の承認（lint/approvals.ts）を確かめる。CI では流さず、Git のフックだけが流す:
 *   node scripts/check-approvals.ts commit <メッセージのファイル>（.vite-hooks/commit-msg）
 *   node scripts/check-approvals.ts push <比べる元> <送り先の名前...>（.vite-hooks/pre-push）
 * - Claude と書いた Co-Authored-By のあるコミットが、承認を書いたり変えたり、lint/config-lock.json を変えたりしたら落とす（作るのは通す）
 * - 承認を待つ行が残ったまま main へ送ろうとしたら落とす。ほかの枝へは知らせだけ
 * - lint の設定を鍵より強めていたら、鍵を作り直すよう知らせる（落とさない）
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Approval } from "../lint/approvals.ts";
import { config, disables } from "../lint/approvals.ts";
import { lint } from "../lint/config.ts";
import { loosenings, snapshot } from "../lint/lock.ts";
import { say } from "../lint/say.ts";

const APPROVALS = "lint/approvals.ts";
const LOCK = "lint/config-lock.json";
const [mode = "", ...inputs] = process.argv.slice(2);
const AGENT = /^co-authored-by:\s*claude\b/imu;

function git(...args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" });
}

function error(file: string, line: number, message: string): void {
  process.exitCode = 1;
  console.error(`${file}:${line}: ${message}`);
}

function warn(file: string, line: number, message: string): void {
  console.error(`${file}:${line}: 知らせ: ${message}`);
}

/** 承認の行が並ぶ順（disables、config）に、approvedBy の行の番号。 */
function approvalLines(text: string): number[] {
  return text
    .split("\n")
    .map((line, index) => (/^\s*approvedBy:\s*(?:null|["'])/u.test(line) ? index + 1 : 0))
    .filter((line) => line !== 0);
}

function checkPending(report: typeof error): void {
  const lines = approvalLines(readFileSync(APPROVALS, "utf8"));
  const entries: (Approval & { what: string })[] = [
    ...disables.map((entry) => ({ ...entry, what: `${entry.file} の ${entry.rule} を外す行` })),
    ...config.map((entry) => ({ ...entry, what: `lint の設定の変更（${entry.change}）` })),
  ];
  for (const [index, entry] of entries.entries()) {
    if (entry.approvedBy === null || entry.approvedAt === null) {
      report(
        APPROVALS,
        lines[index] ?? 1,
        say(
          "meta/approval-pending",
          `${entry.what}が人の承認を待っている（理由: ${entry.reason}）`,
          "lint を外すか緩めるかは人が決める。承認のないまま main に入れない",
          "コードを直してその行を消すか、人に lint/approvals.ts の approvedBy（名前）と approvedAt（YYYY-MM-DD）を書いてもらう",
        ),
      );
    }
  }
}

type Approvals = { disables: Approval[]; config: Approval[] };

/** あるコミット（":" なら stage した中身）の lint/approvals.ts を読む（なければ空）。 */
async function approvalsAt(commit: string, dir: string): Promise<Approvals> {
  let text: string;
  try {
    text = execFileSync("git", ["show", commit === ":" ? `:${APPROVALS}` : `${commit}:${APPROVALS}`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return { disables: [], config: [] };
  }
  const file = path.join(dir, `${commit.replaceAll(/[^\w]/gu, "_")}_.ts`);
  writeFileSync(file, text);
  return (await import(pathToFileURL(file).href)) as Approvals;
}

/** 承認の書いてある行（承認の2つを含めた中身）。同じものが2つあれば2回数える。 */
function approved(approvals: Approvals): string[] {
  return [...approvals.disables, ...approvals.config]
    .filter((entry) => entry.approvedBy !== null || entry.approvedAt !== null)
    .map((entry) => JSON.stringify(entry, Object.keys(entry).toSorted()));
}

/** 承認を書き足したか変えた行（before になく after にある承認）。 */
function addedApprovals(before: readonly string[], after: readonly string[]): string[] {
  const left = [...before];
  return after.filter((entry) => {
    const at = left.indexOf(entry);
    if (at === -1) return true;
    left.splice(at, 1);
    return false;
  });
}

/** Claude と書いた Co-Authored-By のあるコミットと、そこで変えたファイル。 */
function agentCommits(base: string): { commit: string; changes: string[][] }[] {
  return git("rev-list", "--no-merges", "--reverse", `${base}..HEAD`)
    .split("\n")
    .filter((commit) => commit !== "" && AGENT.test(git("log", "-1", "--format=%B", commit)))
    .map((commit) => ({
      commit,
      changes: git("diff-tree", "--no-commit-id", "-r", "--name-status", "--root", commit)
        .split("\n")
        .map((line) => line.split("\t")),
    }));
}

/** 作るコミット（stage した中身）を、それが Claude と書いたコミットなら見る。 */
function stagedCommit(messageFile: string): { commit: string; changes: string[][] }[] {
  if (!AGENT.test(readFileSync(messageFile, "utf8"))) return [];
  const changes = git("diff", "--cached", "--name-status")
    .split("\n")
    .map((line) => line.split("\t"));
  return [{ commit: ":", changes }];
}

async function checkCommits(commits: { commit: string; changes: string[][] }[]): Promise<void> {
  const dir = mkdtempSync(path.join(tmpdir(), "approvals-"));
  // 承認の中身はコミットごとに別のファイルに書いて読むので、まとめて読む
  const reads = await Promise.all(
    commits.map(async ({ commit, changes }) =>
      changes.some(([, file]) => file === APPROVALS)
        ? addedApprovals(
            approved(await approvalsAt(commit === ":" ? "HEAD" : `${commit}^`, dir)),
            approved(await approvalsAt(commit, dir)),
          )
        : [],
    ),
  );
  for (const [index, { commit, changes }] of commits.entries()) {
    const short = commit === ":" ? "（いま作るもの）" : commit.slice(0, 12);
    if (changes.some(([status, file]) => file === LOCK && status !== "A")) {
      error(
        LOCK,
        1,
        say(
          "meta/lint-config-lock",
          `エージェントのコミット ${short} が ${LOCK} を変えた`,
          "鍵は lint の設定の承認された形で、変えるのは人だけ",
          "コミットから鍵の変更を外す。鍵を作り直すのは人（node scripts/lint-lock.ts）",
        ),
      );
    }
    for (const entry of reads[index] ?? []) {
      error(
        APPROVALS,
        1,
        say(
          "meta/approval-by-agent",
          `エージェントのコミット ${short} が承認を書いたか変えた: ${entry}`,
          "承認は人のもの。エージェントは approvedBy と approvedAt を null にした頼む行だけを足せる",
          "コミットから承認の変更を外し、人に承認してもらう",
        ),
      );
    }
  }
}

function checkLockFresh(): void {
  const locked = snapshot(JSON.parse(readFileSync(LOCK, "utf8")));
  const tightened = loosenings(snapshot(lint), locked);
  if (tightened.length === 0) return;
  warn(
    LOCK,
    1,
    say(
      "meta/lint-config-lock-stale",
      `lint の設定を鍵より強めた（${tightened.map((each) => each.key).join("、")}）`,
      "鍵が前の弱い設定のままだと、あとで強めた所を黙って戻せる",
      "人が node scripts/lint-lock.ts を流して鍵を作り直す",
    ),
  );
}

if (mode === "commit" && inputs[0] !== undefined) {
  await checkCommits(stagedCommit(inputs[0]));
} else if (mode === "push" && inputs[0] !== undefined) {
  const [base, ...targets] = inputs;
  await checkCommits(agentCommits(base));
  checkPending(targets.includes("refs/heads/main") ? error : warn);
  checkLockFresh();
} else {
  error(
    "scripts/check-approvals.ts",
    1,
    "使い方: check-approvals.ts commit <メッセージのファイル> | push <比べる元> <送り先の名前...>",
  );
}
