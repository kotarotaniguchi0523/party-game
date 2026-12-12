/**
 * lint の設定の鍵（lint/config-lock.json）を、いまの設定（lint/config.ts）から作り直す。
 * 強めた変更を入れたあとに流す（設定が鍵より緩ければ作り直さずに落ちる）:
 *   pnpm lint-lock
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { lint } from "../lint/config.ts";
import { loosenings, snapshot } from "../lint/lock.ts";
import { say } from "../lint/say.ts";

const LOCK = "lint/config-lock.json";

const loose = loosenings(snapshot(JSON.parse(readFileSync(LOCK, "utf8"))), snapshot(lint));
if (loose.length > 0) {
  console.error(
    `${LOCK}:1: ${say(
      "meta/lint-config-lock",
      `lint の設定が鍵より緩い（${loose.map((each) => each.key).join("、")}）`,
      "緩めた設定で鍵を作り直すと、緩めたことが見えなくなる",
      "設定を戻し、コードを直して規則に合わせる",
    )}`,
  );
  process.exitCode = 1;
} else {
  writeFileSync(LOCK, `${JSON.stringify(snapshot(lint), null, 2)}\n`);
  // 書式はリポジトリの整形（oxfmt）にそろえる
  const formatted = spawnSync("vp", ["fmt", LOCK], { stdio: "inherit" });
  process.exitCode = formatted.status ?? 1;
}
