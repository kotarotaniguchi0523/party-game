import { types } from "xstate";
import type { Word } from "../shared/dataset";
import type { Bet, BetRejectReason } from "../shared/protocol";
import type { Chip } from "../shared/rules";

/** 本番とデモで共通の賭けの台帳。`coins` はチームごとの使える残高。 */
export type Ledger = { coins: Record<string, number>; bets: Bet[] };

export type PlaceEvent = { opId: string; memberId: string; teamId: string; wordId: string; amount: Chip };
export type UndoEvent = { opId: string; memberId: string; target: string };

/** 機械が断る理由。受付中でない（closed）は、機械が受け付けないことで分かる。 */
export type BetRefusal = Exclude<BetRejectReason, "closed">;
/** 本番とデモの機械の `schemas.rejections`。 */
export const betRejections = {
  invalid: types<undefined>(),
  insufficient: types<undefined>(),
  notYours: types<undefined>(),
} satisfies Record<BetRefusal, unknown>;

/** チップを置いた台帳か、断る理由。 */
export function placeBet(ledger: Ledger, event: PlaceEvent, board: readonly Word[]): Ledger | BetRefusal {
  if (!board.some((word) => word.id === event.wordId)) return "invalid";
  const left = (ledger.coins[event.teamId] ?? 0) - event.amount;
  if (left < 0) return "insufficient";
  const { opId, memberId, teamId, wordId, amount } = event;
  return {
    coins: { ...ledger.coins, [teamId]: left },
    bets: [...ledger.bets, { opId, memberId, teamId, wordId, amount }],
  };
}

/** チップを外した台帳か、断る理由。 */
export function undoBet(ledger: Ledger, event: UndoEvent): Ledger | BetRefusal {
  const bet = ledger.bets.find((b) => b.opId === event.target);
  if (!bet) return "invalid";
  if (bet.memberId !== event.memberId) return "notYours";
  return {
    coins: { ...ledger.coins, [bet.teamId]: (ledger.coins[bet.teamId] ?? 0) + bet.amount },
    bets: ledger.bets.filter((b) => b !== bet),
  };
}

/** 台帳を次の context にするか、理由を付けて断る。本番とデモの機械の bet.place と bet.undo で使う。 */
export const ledgerOr = <R>(
  next: Ledger | BetRefusal,
  reject: (rejections: [{ type: BetRefusal }]) => R,
): R | { context: Ledger } => (typeof next === "string" ? reject([{ type: next }]) : { context: next });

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
