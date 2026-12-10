/**
 * 鍵（test/locks）に書く今の値を出す: node scripts/print-locks.ts <名前>
 * 出た値を鍵に写すのは、減らすときだけ。増やすのは人が決める。
 */
import {
  atomFiles,
  colorLiterals,
  commentBytes,
  dependencyNames,
  modelTests,
  oracleLaws,
  ruleComments,
  screensWithoutVrt,
  untestedRequirements,
} from "../test/meta/sources.ts";

const READERS: Record<string, () => unknown> = {
  atomFiles,
  colorLiterals,
  commentBytes: () => ({ bytes: commentBytes() }),
  dependencyNames,
  laws: () => ({ oracles: oracleLaws(), models: modelTests() }),
  ruleComments,
  screensWithoutVrt,
  untestedRequirements,
};

const read = READERS[process.argv[2] ?? ""];
if (read === undefined) {
  console.error(`使える名前: ${Object.keys(READERS).join(", ")}`);
  process.exitCode = 1;
} else {
  console.log(JSON.stringify(read(), null, 2));
}
