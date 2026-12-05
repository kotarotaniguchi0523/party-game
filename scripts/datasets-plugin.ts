import { resolve } from "node:path";
import type { Plugin } from "vite";
import { DATA_DIR, loadDatasets } from "./datasets.ts";

const ID = "virtual:datasets";
const RESOLVED = `\0${ID}`;

/**
 * `virtual:datasets` として、検査を通ったデータセットとその版を Worker に埋め込む。
 * 画面からは import しない（答えを端末に配らないため。端末へはルームが答えを抜いて渡す）。検査に落ちたらビルドが止まる。
 */
export function datasetsPlugin(): Plugin {
  return {
    name: "datasets",
    resolveId: (id) => (id === ID ? RESOLVED : undefined),
    load(id) {
      if (id !== RESOLVED) return;
      const { files, datasets, version } = loadDatasets(DATA_DIR);
      // 端末側の開発サーバーは相対パスを import として解決しようとして失敗するので、絶対パスで渡す
      for (const file of files) this.addWatchFile(resolve(file));
      // 大きなオブジェクトのリテラルより、JSON の文字列を JSON.parse する方が読み込みが速い
      const json = JSON.stringify(JSON.stringify(datasets));
      return `export const dataVersion = ${JSON.stringify(version)};\nexport const datasets = JSON.parse(${json});\n`;
    },
  };
}
