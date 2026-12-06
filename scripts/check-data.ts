// 上げる前の検査: node scripts/check-data.ts datasets/artist-a.json ...
import { checkFile } from "./datasets.ts";

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("使い方: vp run check-data <JSONファイル> ...");
  process.exit(2);
}
let failed = false;
for (const file of files) {
  const result = checkFile(file);
  if (result.ok) {
    console.log(`OK  ${file}（ワード ${result.dataset.words.length}、曲 ${result.dataset.songs.length}）`);
  } else {
    for (const issue of result.issues) console.error(`NG  ${file}: ${issue}`);
    failed = true;
  }
}
process.exit(failed ? 1 : 0);
