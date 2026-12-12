// ビルドの前に、Workers KV のデータセットで src/data を置き換える: DATASETS_KV=<名前空間の ID> node scripts/pull-data.ts
// 検査はビルド（virtual:datasets）が同じ定義で行う。
import { spawnSync } from "node:child_process";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DATA_DIR } from "./datasets.ts";

const PREFIX = "datasets/";
const namespace = process.env.DATASETS_KV;
if (!namespace) {
  console.error("DATASETS_KV に KV の名前空間の ID を入れてください");
  process.exit(2);
}
// 手元の試し用に、`--local` などをそのまま cf に渡せる。
const extra = process.argv.slice(2);
const cf = (...args: string[]) => {
  const run = spawnSync("cf", ["kv", "keys", ...args, "--namespace-id", namespace, ...extra], {
    maxBuffer: 64 * 1024 * 1024,
  });
  if (run.error) throw run.error;
  if (run.status !== 0) {
    process.stderr.write(run.stderr);
    throw new Error(`cf kv keys ${args.join(" ")} が失敗しました`);
  }
  return { stdout: run.stdout, stderr: run.stderr.toString() };
};

// 一覧はページに分かれて届く。次のページの目印（cursor）は標準エラーの `result_info: {...}` の行に出る
// （`--quiet` を付けると出ない）。空になるまでたどる
const keys: string[] = [];
let cursor = "";
do {
  const page = cf("list", "--prefix", PREFIX, ...(cursor ? ["--cursor", cursor] : []));
  keys.push(...(JSON.parse(page.stdout.toString()) as { name: string }[]).map((key) => key.name));
  const info = /^result_info: (?<info>.*)$/mu.exec(page.stderr)?.groups?.info;
  cursor = info ? ((JSON.parse(info) as { cursor?: string }).cursor ?? "") : "";
} while (cursor);
const jsonKeys = keys.filter((key) => key.endsWith(".json"));
if (jsonKeys.length === 0) {
  console.error(`KV の名前空間 ${namespace} の ${PREFIX} にデータセットがありません`);
  process.exit(1);
}

// 全部取れてから置き換える。途中で失敗しても、いまの src/data はそのまま残る。
// キーの `/` は cf が URL に入れるときに直すので、そのまま渡す（自分で %2F にすると見つからない）
const files = jsonKeys.map((key) => [path.basename(key), cf("get", key, "--quiet").stdout] as const);
for (const name of readdirSync(DATA_DIR)) if (name.endsWith(".json")) rmSync(path.join(DATA_DIR, name));
for (const [name, body] of files) writeFileSync(path.join(DATA_DIR, name), body);
console.log(`${jsonKeys.length} 件のデータセットを ${DATA_DIR} に書きました`);
