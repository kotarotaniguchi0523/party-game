import type { Word } from "../shared/dataset";
import type { Bet, BetRejectReason, ServerMessage } from "../shared/protocol";
import type { Chip } from "../shared/rules";

/** 賭けた端末に返す結果。同じ操作番号がまた届いたら、これをそのまま返す。 */
export type BetOutcome = Extract<ServerMessage, { type: "bet.applied" | "bet.rejected" }>;

/** 本番とデモで共通の賭けの台帳。`coins` はチームごとの使える残高、`ops` は処理済みの操作番号。 */
export type Ledger = { coins: Record<string, number>; bets: Bet[]; ops: Record<string, BetOutcome> };

export type PlaceEvent = { opId: string; memberId: string; teamId: string; wordId: string; amount: Chip };
export type UndoEvent = { opId: string; memberId: string; target: string };

export function rejectBet(ledger: Ledger, opId: string, reason: BetRejectReason): Pick<Ledger, "ops"> {
  return { ops: { ...ledger.ops, [opId]: { type: "bet.rejected", opId, reason } } };
}

/** 受付中でない局面の賭けと取り消し。本番とデモの機械の根で受ける。 */
export const rejectClosed = ({ context, event }: { context: Ledger; event: { opId: string } }) => ({
  context: rejectBet(context, event.opId, "closed"),
});

export function placeBet(ledger: Ledger, event: PlaceEvent, board: readonly Word[], demo: boolean): Partial<Ledger> {
  if (!board.some((word) => word.id === event.wordId)) return rejectBet(ledger, event.opId, "invalid");
  const left = (ledger.coins[event.teamId] ?? 0) - event.amount;
  if (left < 0) return rejectBet(ledger, event.opId, "insufficient");
  const { opId, memberId, teamId, wordId, amount } = event;
  const bet = { opId, memberId, teamId, wordId, amount };
  return {
    coins: { ...ledger.coins, [teamId]: left },
    bets: [...ledger.bets, bet],
    ops: { ...ledger.ops, [opId]: { type: "bet.applied", op: { kind: "place", bet }, teamId, coins: left, demo } },
  };
}

export function undoBet(ledger: Ledger, event: UndoEvent, demo: boolean): Partial<Ledger> {
  const bet = ledger.bets.find((b) => b.opId === event.target);
  if (!bet) return rejectBet(ledger, event.opId, "invalid");
  if (bet.memberId !== event.memberId) return rejectBet(ledger, event.opId, "notYours");
  const coins = (ledger.coins[bet.teamId] ?? 0) + bet.amount;
  const op = { kind: "undo" as const, opId: event.opId, target: event.target };
  return {
    coins: { ...ledger.coins, [bet.teamId]: coins },
    bets: ledger.bets.filter((b) => b !== bet),
    ops: { ...ledger.ops, [event.opId]: { type: "bet.applied", op, teamId: bet.teamId, coins, demo } },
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
