declare module "virtual:datasets" {
  import type { Dataset } from "./shared/dataset";
  /** ビルドに入っているデータセットの版（中身から作った短い値）。 */
  export const dataVersion: string;
  export const datasets: readonly Dataset[];
}
