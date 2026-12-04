import type { Word } from "../shared/dataset";
import type { Bet, BetRejectReason, ServerMessage } from "../shared/protocol";
import type { Chip } from "../shared/rules";

type WithoutDemo<T> = T extends unknown ? Omit<T, "demo"> : never;
/** 賭けた端末に返す結果。本番かデモかは、RoomCore が送るときに付ける。 */
type BetOutcome = WithoutDemo<Extract<ServerMessage, { type: "bet.applied" | "bet.rejected" }>>;

/** 本番とデモで共通の賭けの台帳。`coins` はチームごとの使える残高、`last` は直前の操作の結果。 */
export type Ledger = { coins: Record<string, number>; bets: Bet[]; last: BetOutcome | null };

export type PlaceEvent = { opId: string; memberId: string; teamId: string; wordId: string; amount: Chip };
export type UndoEvent = { opId: string; memberId: string; target: string };

export const rejected = (opId: string, reason: BetRejectReason): BetOutcome => ({ type: "bet.rejected", opId, reason });

export function placeBet(ledger: Ledger, event: PlaceEvent, board: readonly Word[]): Partial<Ledger> {
  if (!board.some((word) => word.id === event.wordId)) return { last: rejected(event.opId, "invalid") };
  const left = (ledger.coins[event.teamId] ?? 0) - event.amount;
  if (left < 0) return { last: rejected(event.opId, "insufficient") };
  const { opId, memberId, teamId, wordId, amount } = event;
  const bet = { opId, memberId, teamId, wordId, amount };
  return {
    coins: { ...ledger.coins, [teamId]: left },
    bets: [...ledger.bets, bet],
    last: { type: "bet.applied", op: { kind: "place", bet }, teamId, coins: left },
  };
}

export function undoBet(ledger: Ledger, event: UndoEvent): Partial<Ledger> {
  const bet = ledger.bets.find((b) => b.opId === event.target);
  if (!bet) return { last: rejected(event.opId, "invalid") };
  if (bet.memberId !== event.memberId) return { last: rejected(event.opId, "notYours") };
  const coins = (ledger.coins[bet.teamId] ?? 0) + bet.amount;
  const op = { kind: "undo" as const, opId: event.opId, target: event.target };
  return {
    coins: { ...ledger.coins, [bet.teamId]: coins },
    bets: ledger.bets.filter((b) => b !== bet),
    last: { type: "bet.applied", op, teamId: bet.teamId, coins },
  };
}

/** どのチームにも同じ額を配った残高。 */
export const coinsFor = (teamIds: readonly string[], amount: number): Record<string, number> =>
  Object.fromEntries(teamIds.map((id) => [id, amount]));

/** 賭けを全部持ち主に戻した残高（中断）。 */
export function refund(ledger: Ledger): Record<string, number> {
  const coins = { ...ledger.coins };
  for (const bet of ledger.bets) coins[bet.teamId] = (coins[bet.teamId] ?? 0) + bet.amount;
  return coins;
}

/** 開示で払い戻しを足した残高。 */
export function addPayouts(coins: Record<string, number>, payouts: Record<string, number>): Record<string, number> {
  const next = { ...coins };
  for (const [teamId, amount] of Object.entries(payouts)) next[teamId] = (next[teamId] ?? 0) + amount;
  return next;
}
