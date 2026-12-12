/**
 * 使い捨ての Git リポジトリでフックのスクリプトを流す道具（test/lint-guard.test.ts から使う）。テストのコードでは Node の組み込みを読み込まないので、ここに置く。
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

type Files = Record<string, string>;

function write(dir: string, files: Files): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  }
}

/** `committed` を最初のコミットにし、`staged` を stage したリポジトリの場所。 */
export function scratchRepo(committed: Files, staged: Files = {}): string {
  const dir = mkdtempSync(path.join(tmpdir(), "scratch-repo-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "test");
  write(dir, committed);
  git("add", ".");
  git("commit", "-qm", "init");
  write(dir, staged);
  git("add", ".");
  return dir;
}

/** このリポジトリのスクリプトを、`dir` で流す。 */
export function runScript(dir: string, script: string, args: string[] = []): { status: number | null; stderr: string } {
  const run = spawnSync(process.execPath, [path.resolve(script), ...args], { cwd: dir, encoding: "utf8" });
  return { status: run.status, stderr: run.stderr };
}

/** `dir` の中のファイルの中身。 */
export function readIn(dir: string, file: string): string {
  return readFileSync(path.join(dir, file), "utf8");
}
