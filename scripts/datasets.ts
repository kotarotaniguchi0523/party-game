import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { checkDataset, type Dataset } from "../src/shared/dataset.ts";

/** ビルドに入れるデータセットの置き場所。`pull-data` が R2 の中身で置き換える。 */
export const DATA_DIR = "src/data";

/** JSON ファイル1つを検査する。ファイル名は `{歌手のID}.json` にそろえる。 */
export function checkFile(path: string): { dataset?: Dataset; issues: string[] } {
  let input: unknown;
  try {
    input = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { issues: [`JSON として読めません（${(error as Error).message}）`] };
  }
  const result = checkDataset(input);
  if (!result.ok) return { issues: result.issues };
  const expected = `${result.dataset.artist.id}.json`;
  if (basename(path) !== expected) return { issues: [`ファイル名を ${expected} にしてください`] };
  return { dataset: result.dataset, issues: [] };
}

/** フォルダの中のデータセットをすべて検査して読む。1つでもだめなら、理由を並べて止める。 */
export function loadDatasets(dir: string): { files: string[]; datasets: Dataset[]; version: string } {
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => join(dir, name));
  const datasets: Dataset[] = [];
  const problems: string[] = [];
  for (const file of files) {
    const { dataset, issues } = checkFile(file);
    if (dataset) datasets.push(dataset);
    problems.push(...issues.map((issue) => `${file}: ${issue}`));
  }
  if (files.length === 0) problems.push(`${dir} にデータセットがありません`);
  if (problems.length > 0) throw new Error(`データセットに問題があります\n${problems.join("\n")}`);
  const version = createHash("sha256").update(JSON.stringify(datasets)).digest("hex").slice(0, 12);
  return { files, datasets, version };
}
