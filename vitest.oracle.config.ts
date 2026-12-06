import { defineConfig } from "vite-plus";

// 抜けの検査（oracle-gaps）用。検査は test.projects を持つ設定を読まないので、vitest.config.ts の node の層と同じファイルを
// 1つの層で流す。変えたコードを判定するのはオラクル（test/oracles）だけで、ほかのテストは結果を知らせるだけ（ふつうのテスト）
export default defineConfig({
  test: {
    include: ["test/*.test.ts", "test/model/**/*.test.ts", "test/oracles/**/*.test.ts"],
    environment: "node",
  },
});
