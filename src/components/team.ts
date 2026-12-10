import type { CSSProperties } from "react";

/** チームの色。`view.teams` の並び順で、styles の --team-1 〜 --team-8 を使う。 */
export const teamStyle = (index: number): CSSProperties =>
  ({ "--team": `var(--team-${index + 1})`, "--team-ink": `var(--team-${index + 1}-ink)` }) as CSSProperties;

const NUMBER = new Intl.NumberFormat();
/** コインの枚数（3桁ごとの区切り）。 */
export const formatCoins = (coins: number): string => NUMBER.format(coins);
const SIGNED = new Intl.NumberFormat(undefined, { signDisplay: "exceptZero" });
/** 増減した枚数（3桁ごとの区切りと、0 でなければ符号）。 */
export const formatDelta = (delta: number): string => SIGNED.format(delta);

/** ニックネームの入力欄の名前（form の name）。form の action は FormData のこの名前から読む。 */
export const NICKNAME_FIELD = "nickname";
/** チームを選ぶ欄の名前（form の name）。値はチームの ID か NO_TEAM。 */
export const TEAM_FIELD = "team";
/** チームを選ぶ欄で「どのチームにも入らない（司会だけ）」を表す値。チームの ID（t1 など）には使わない文字にする。 */
export const NO_TEAM = "-";
/** チームを選ぶ欄の値から、送るチームの ID（どのチームにも入らなければ null）。 */
export const teamIdOf = (choice: string): string | null => (choice === NO_TEAM ? null : choice);
/** チームの ID（どのチームにも入っていなければ null）から、チームを選ぶ欄の値。`teamIdOf` の逆。 */
export const choiceOf = (teamId: string | null): string => teamId ?? NO_TEAM;
