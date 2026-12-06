// pnpm install のあとに Git のフック（hk.pkl）を入れる（package.json の prepare）。
// hk がない、CI の中、HK=0 のときは何もしない。入れられなくても pnpm install は止めない（いつも 0 で終わる）
import { spawnSync } from "node:child_process";

const skip = process.env.CI !== undefined || process.env.HK === "0";
if (!skip) {
  const result = spawnSync("hk", ["install"], { stdio: "inherit" });
  if (result.error !== undefined || result.status !== 0) {
    console.warn(
      "Git のフックは入れていません。hk を入れて（mise install）から hk install を流してください（docs/testing.md）",
    );
  }
}
