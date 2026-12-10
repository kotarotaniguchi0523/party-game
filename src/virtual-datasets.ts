/** `virtual:datasets` の型（中身はビルドが作る。tsconfig の paths で読む）。 */
import type { Dataset } from "./shared/dataset";

/** データセットの版。 */
export declare const dataVersion: string;
/** 検査を通ったデータセット。 */
export declare const datasets: readonly Dataset[];
