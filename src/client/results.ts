/** 局面から結果の見せ方を決める純粋な関数。atoms.ts が読む。 */
import { datasetOf } from "../shared/dataset";
import type { Dataset, Word } from "../shared/dataset";
import type { BestHit, Bet, RoundResult, Stage } from "../shared/protocol";

type Screen = "lobby" | "board" | "roundResult" | "final";
/** 演出の段階（要件の「演出の仕様」）。 */
export type WinTier = "none" | "small" | "medium" | "large" | "jackpot";

export function screenOf(stage: Stage | undefined): Screen | null {
  switch (stage) {
    case undefined:
      return null;
    case "lobby":
      return "lobby";
    case "revealed":
      return "roundResult";
    case "finished":
    case "closed":
      return "final";
    default:
      return "board";
  }
}

function tierOf(coins: number): WinTier {
  if (coins >= 1000) return "large";
  if (coins >= 300) return "medium";
  return coins > 0 ? "small" : "none";
}

/** 開示した曲でチームが増やしたコイン、残高に足された額（`paid`）、演出の段階。 */
export function winOf(
  settled: RoundResult | null,
  words: readonly Word[],
  bets: readonly Bet[],
  teamId: string | undefined,
): { coins: number; paid: number; tier: WinTier } | null {
  if (!settled || words.length === 0 || !teamId) return null;
  const coins = Math.max(0, settled.deltas[teamId] ?? 0);
  // いちばん高いオッズのワードが複数あれば、そのどれを当てても大穴
  const top = Math.max(...words.map((word) => word.odds));
  const tops = new Set(words.filter((word) => word.odds === top).map((word) => word.id));
  const hitIds = new Set(settled.answers);
  const jackpot =
    coins > 0 && bets.some((bet) => bet.teamId === teamId && tops.has(bet.wordId) && hitIds.has(bet.wordId));
  return { coins, paid: settled.payouts[teamId] ?? 0, tier: jackpot ? "jackpot" : tierOf(coins) };
}

export function bestHitsOf(
  hits: readonly BestHit[],
  teams: readonly { id: string; name: string }[],
  datasets: readonly Dataset[],
): { wordId: string; text: string; odds: number; teams: string[] }[] {
  const byWord = Map.groupBy(hits, (hit) => hit.wordId);
  return [...byWord].map(([wordId, sameWord]) => {
    // ワードの文字とオッズは、そのワードの最初の行から取る
    const first = sameWord[0]!;
    const word = datasetOf(datasets, first.artistId)?.words.find((each) => each.id === wordId);
    return {
      wordId,
      text: word?.text ?? wordId,
      odds: first.odds,
      teams: sameWord.flatMap((hit) => teams.filter((team) => team.id === hit.teamId).map((team) => team.name)),
    };
  });
}
