/**
 * リポジトリのファイルを読む道具（決まりのテストから使う）。テストのコードでは Node の組み込みを読み込まないので、ここに置く。
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

/** Git が見るファイル（コミットしたものと、無視していない新しいもの）のうち、いまあるもの。 */
export function repoFiles(): string[] {
  return execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
    .split("\n")
    .filter((file) => file !== "" && existsSync(file));
}

/** ファイルの中身（UTF-8）。 */
export function readText(file: string): string {
  return readFileSync(file, "utf8");
}

/** ファイルがあるか。 */
export function exists(file: string): boolean {
  return existsSync(file);
}
