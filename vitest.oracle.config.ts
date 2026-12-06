import { defineConfig } from "vite-plus";

// vitest.config.ts の node の層と同じファイルを、projects を持たない1つの層で流す設定。2つの道具が使う。
// - 抜けの検査（oracle-gaps）。検査は test.projects を持つ設定を読まない。変えたコードを判定するのはオラクル（test/oracles）だけで、
//   ほかのテストは結果を知らせるだけ（ふつうのテスト）
// - ミューテーションテスト（mutator、mutator.config.json の vitestConfig）。worker の層（workerd の中のテスト）は、mutator が
//   テストの流し手を作り直すときに @cloudflare/vitest-plugin が落ちるので流さない（docs/testing.md）
export default defineConfig({
  test: {
    include: ["test/*.test.ts", "test/model/**/*.test.ts", "test/oracles/**/*.test.ts"],
    environment: "node",
  },
});
