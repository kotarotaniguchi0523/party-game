/**
 * lint の設定の鍵（lint/config-lock.json）を、いまの設定（lint/config.ts）から作り直す。人が流す（エージェントのフックは止める）。
 * 強めた変更を入れたあとに流す（緩めた設定では鍵を作り直さない）:
 *   pnpm lint-lock
 */
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { lint } from "../lint/config.ts";
import { snapshot } from "../lint/lock.ts";

const LOCK = "lint/config-lock.json";

writeFileSync(LOCK, `${JSON.stringify(snapshot(lint), null, 2)}\n`);
// 書式はリポジトリの整形（oxfmt）にそろえる
const formatted = spawnSync("vp", ["fmt", LOCK], { stdio: "inherit" });
process.exitCode = formatted.status ?? 1;
