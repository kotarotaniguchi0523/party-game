// 上げる前の検査: node scripts/check-data.ts datasets/artist-a.json ...
import { checkFile } from "./datasets.ts";

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("使い方: vp run check-data <JSONファイル> ...");
  process.exit(2);
}
let failed = false;
for (const file of files) {
  const { dataset, issues } = checkFile(file);
  if (dataset) console.log(`OK  ${file}（ワード ${dataset.words.length}、曲 ${dataset.songs.length}）`);
  for (const issue of issues) console.error(`NG  ${file}: ${issue}`);
  failed ||= issues.length > 0;
}
process.exit(failed ? 1 : 0);
