/**
 * `virtual:datasets` の型。中身は scripts/datasets-plugin.ts がビルドで作り、型の検査だけが tsconfig.json の paths で
 * このファイルを読む（宣言ファイルの中では相対パスの import が書けないので、ふつうのファイルにした）。
 */
import type { Dataset } from "./shared/dataset";

/** ビルドに入っているデータセットの版（中身から作った短い値）。 */
export declare const dataVersion: string;
/** 検査を通ったデータセット。 */
export declare const datasets: readonly Dataset[];
