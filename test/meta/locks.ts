/**
 * 鍵のファイル（test/locks）の読み方と、鍵との比べ方。鍵は人が見て決めたいまの姿で、減らすのはよく、増やすのは人が決める
 * （CODEOWNERS で test/locks/ は人の承認が要る）。作り直すときは node scripts/print-locks.ts で今の値を出す。
 */
import { readText } from "../../scripts/repo-files.ts";

export function readLock(name: string): unknown {
  return JSON.parse(readText(`test/locks/${name}`));
}

/** 今の一覧のうち、鍵にないもの（増えたもの）。 */
export const added = (current: readonly string[], lock: readonly string[]): string[] =>
  current.filter((item) => !lock.includes(item));

/** 鍵のうち、今の一覧にないもの（直って減ったもの。鍵からも消す）。 */
export const removed = (current: readonly string[], lock: readonly string[]): string[] =>
  lock.filter((item) => !current.includes(item));
