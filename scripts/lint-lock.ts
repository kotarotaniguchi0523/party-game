/**
 * lint の設定の鍵（lint/config-lock.json）を、いまの設定（lint/config.ts）から作り直す。人が流す（エージェントのフックは止める）。
 * 緩めた変更を lint/approvals.ts の config で承認したあとか、強めた変更を入れたあとに流す:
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
