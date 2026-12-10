import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { checkDataset, karaokeBoardIssues } from "../src/shared/dataset.ts";
import type { Dataset, DatasetCheck } from "../src/shared/dataset.ts";

/** ビルドに入れるデータセットの置き場所。`pull-data` が Workers KV の中身で置き換える。 */
export const DATA_DIR = "src/data";

/** JSON ファイル1つを検査する。ファイル名は `{歌手のID}.json` にそろえる。 */
export function checkFile(file: string): DatasetCheck {
  let input: unknown;
  try {
    input = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return { ok: false, issues: [`JSON として読めません（${(error as Error).message}）`] };
  }
  const result = checkDataset(input);
  if (!result.ok) return result;
  const expected = `${result.dataset.artist.id}.json`;
  if (path.basename(file) !== expected) return { ok: false, issues: [`ファイル名を ${expected} にしてください`] };
  const board = karaokeBoardIssues(result.dataset);
  return board.length > 0 ? { ok: false, issues: board } : result;
}

/** フォルダの中のデータセットをすべて検査して読む。1つでもだめなら、理由を並べて止める。 */
export function loadDatasets(dir: string): { files: string[]; datasets: Dataset[]; version: string } {
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .toSorted()
    .map((name) => path.join(dir, name));
  const datasets: Dataset[] = [];
  const problems: string[] = [];
  for (const file of files) {
    const result = checkFile(file);
    if (result.ok) datasets.push(result.dataset);
    else problems.push(...result.issues.map((issue) => `${file}: ${issue}`));
  }
  if (files.length === 0) problems.push(`${dir} にデータセットがありません`);
  if (problems.length > 0) throw new Error(`データセットに問題があります\n${problems.join("\n")}`);
  const version = createHash("sha256").update(JSON.stringify(datasets)).digest("hex").slice(0, 12);
  return { files, datasets, version };
}
