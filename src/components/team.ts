import type { CSSProperties } from "react";

/** チームの色。`view.teams` の並び順で、styles の --team-1 〜 --team-8 を使う。 */
export const teamStyle = (index: number) =>
  ({ "--team": `var(--team-${index + 1})`, "--team-ink": `var(--team-${index + 1}-ink)` }) as CSSProperties;

const NUMBER = new Intl.NumberFormat();
/** コインの枚数（3桁ごとの区切り）。 */
export const formatCoins = (coins: number) => NUMBER.format(coins);
export const formatDelta = (delta: number) => delta.toLocaleString(undefined, { signDisplay: "exceptZero" });
