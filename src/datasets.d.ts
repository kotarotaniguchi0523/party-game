declare module "virtual:datasets" {
  /** ビルドに入っているデータセットの版（中身から作った短い値）。 */
  export const dataVersion: string;
  // 宣言の中の相対パスの import 文は使えない（TS2439）ので、型の import() で読む
  // oxlint-disable-next-line typescript/consistent-type-imports
  export const datasets: readonly import("./shared/dataset").Dataset[];
}
