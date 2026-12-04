import type { CSSProperties } from "react";

/** チームの色。`view.teams` の並び順で、styles の --team-1 〜 --team-8 を使う。 */
export const teamStyle = (index: number) =>
  ({ "--team": `var(--team-${index + 1})`, "--team-ink": `var(--team-${index + 1}-ink)` }) as CSSProperties;

export const formatDelta = (delta: number) => (delta > 0 ? `+${delta.toLocaleString()}` : delta.toLocaleString());
