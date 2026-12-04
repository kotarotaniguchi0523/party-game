import type { Dataset, Song } from "./dataset";
import type { Bet, RoundResult, Team } from "./protocol";

/** 当たったチップに戻る額（賭けた分を含む）。チップは10の倍数、オッズは小数1桁までなので整数になる。 */
export function payout(amount: number, odds: number): number {
  return (amount * Math.round(odds * 10)) / 10;
}

/** 1曲分の精算。`payouts` は賭けを引いたあとの残高に足す額、`deltas` は賭ける前と比べた増減。 */
export function settleRound(
  bets: readonly Bet[],
  dataset: Dataset,
  song: Song,
): RoundResult & { payouts: Record<string, number> } {
  const answers = new Set(song.answers);
  const odds = new Map(dataset.words.map((word) => [word.id, word.odds]));
  const payouts: Record<string, number> = {};
  const deltas: Record<string, number> = {};
  for (const bet of bets) {
    const back = answers.has(bet.wordId) ? payout(bet.amount, odds.get(bet.wordId) ?? 0) : 0;
    payouts[bet.teamId] = (payouts[bet.teamId] ?? 0) + back;
    deltas[bet.teamId] = (deltas[bet.teamId] ?? 0) + back - bet.amount;
  }
  return { answers: song.answers, payouts, deltas };
}

export type Ranked = { team: Team; rank: number };

/** 残高の多い順。同じ残高は同じ順位にし、次の順位は人数分だけ飛ばす（1, 1, 3）。 */
export function ranking(teams: readonly Team[]): Ranked[] {
  const sorted = teams.toSorted((a, b) => b.coins - a.coins);
  const ranked: Ranked[] = [];
  for (const [index, team] of sorted.entries()) {
    const above = ranked[index - 1];
    ranked.push({ team, rank: above && above.team.coins === team.coins ? above.rank : index + 1 });
  }
  return ranked;
}
