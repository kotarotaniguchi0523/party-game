import type { Plugin } from "vite";
import { DATA_DIR, loadDatasets } from "./datasets.ts";

const ID = "virtual:datasets";
const RESOLVED = `\0${ID}`;

/**
 * `virtual:datasets` として、検査を通ったデータセットとその版を画面と Worker の両方に埋め込む。
 * 検査に落ちたらビルドが止まる。
 */
export function datasetsPlugin(): Plugin {
  return {
    name: "datasets",
    resolveId: (id) => (id === ID ? RESOLVED : undefined),
    load(id) {
      if (id !== RESOLVED) return;
      const { files, datasets, version } = loadDatasets(DATA_DIR);
      for (const file of files) this.addWatchFile(file);
      return `export const dataVersion = ${JSON.stringify(version)};\nexport const datasets = ${JSON.stringify(datasets)};\n`;
    },
  };
}
