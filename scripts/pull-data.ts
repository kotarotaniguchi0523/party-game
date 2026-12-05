// ビルドの前に、R2 のデータセットで src/data を置き換える: DATASETS_BUCKET=<バケット名> node scripts/pull-data.ts
// 検査はビルド（virtual:datasets）が同じ定義で行う。
import { execFileSync } from "node:child_process";
import { readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { DATA_DIR } from "./datasets.ts";

const PREFIX = "datasets/";
const bucket = process.env.DATASETS_BUCKET;
if (!bucket) {
  console.error("DATASETS_BUCKET にバケット名を入れてください");
  process.exit(2);
}
// 手元の試し用に、`--local` などをそのまま cf に渡せる。
const extra = process.argv.slice(2);
const cf = (...args: string[]) =>
  execFileSync("cf", ["r2", "objects", ...args, "--bucket-name", bucket, "--quiet", ...extra], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "inherit"],
  });

const objects = JSON.parse(cf("list", "--prefix", PREFIX, "--per-page", "1000")) as { key: string }[];
const keys = objects.map((object) => object.key).filter((key) => key.endsWith(".json"));
if (keys.length === 0) {
  console.error(`${bucket} の ${PREFIX} にデータセットがありません`);
  process.exit(1);
}

// 全部取れてから置き換える。途中で失敗しても、いまの src/data はそのまま残る
const files = keys.map((key) => [basename(key), cf("get", key)] as const);
for (const name of readdirSync(DATA_DIR)) if (name.endsWith(".json")) rmSync(join(DATA_DIR, name));
for (const [name, body] of files) writeFileSync(join(DATA_DIR, name), body);
console.log(`${keys.length} 件のデータセットを ${DATA_DIR} に書きました`);
