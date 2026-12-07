import * as v from "valibot";
import type { Word } from "../../../shared/dataset";
import { BetSchema } from "../../../shared/protocol";
import type { BetOp, BetRejectReason } from "../../../shared/protocol";
import { ChipSchema } from "../../../shared/rules";

/** 外したチップの記録。`opId` は取り消しの操作番号、`teamId` は外したチップのチーム。 */
const UndoneSchema = v.object({ opId: v.string(), memberId: v.string(), teamId: v.string(), target: v.string() });

/**
 * 本番とデモで共通の賭けの台帳。`coins` はチームごとの使える残高、`bets` はいまの曲に置かれたチップ、
 * `undone` はいまの曲で受け付けた取り消し。同じ操作番号がまた届いたときに、やり直さずに同じ結果を返すために持つ（`doneOp`）。
 * 決まり: 残高は負にならない。1つの操作番号は1つの操作（置いたチップか取り消し）だけを指す。
 */
export const LedgerEntries = {
  coins: v.record(v.string(), v.number()),
  bets: v.array(BetSchema),
  undone: v.array(UndoneSchema),
};
const LedgerObjectSchema = v.object(LedgerEntries);
export type Ledger = v.InferOutput<typeof LedgerObjectSchema>;

/** 台帳の決まりを守っているか。台帳を持つ形（ルームの context）の検査でも使う。 */
export function keepsLedgerRules({ coins, bets, undone }: Ledger): boolean {
  const ops = [...bets, ...undone].map((each) => each.opId);
  return Object.values(coins).every((left) => left >= 0) && new Set(ops).size === ops.length;
}
export const LedgerSchema = v.pipe(LedgerObjectSchema, v.check(keepsLedgerRules));
/** 曲を離れたときの台帳の中身（残高のほか）。 */
export const noBets: Omit<Ledger, "coins"> = { bets: [], undone: [] };

/** チップを置く操作。置いたチップ（`Bet`）と同じ形で、額は決まったチップのどれか。 */
export const PlaceEventSchema = v.object({ ...BetSchema.entries, amount: ChipSchema });
export type PlaceEvent = v.InferOutput<typeof PlaceEventSchema>;
/** 置いたチップ（操作番号 `target`）を外す操作。 */
export const UndoEventSchema = v.object({ opId: v.string(), memberId: v.string(), target: v.string() });
export type UndoEvent = v.InferOutput<typeof UndoEventSchema>;

/**
 * 機械が断る理由。受付中でない（closed）は、機械が受け付けないことで分かる。
 * もう使った操作番号は、ユースケースが先に見つけて同じ結果を返すので、ここまで来ない。来ても台帳には入れない（invalid）。
 */
export type BetRefusal = Exclude<BetRejectReason, "closed">;
/** チップを置いた台帳（変わる項目だけ）か、断る理由。 */
export function placeBet(ledger: Ledger, event: PlaceEvent, board: readonly Word[]): Partial<Ledger> | BetRefusal {
  const word = board.find((each) => each.id === event.wordId);
  if (word === undefined || repeated(ledger, event.opId)) return "invalid";
  const left = (ledger.coins[event.teamId] ?? 0) - event.amount;
  if (left < 0) return "insufficient";
  const { opId, memberId, teamId, wordId, amount } = event;
  return {
    coins: { ...ledger.coins, [teamId]: left },
    bets: [...ledger.bets, { opId, memberId, teamId, wordId, amount }],
  };
}

/** チップを外し、取り消しを記録した台帳（変わる項目だけ）か、断る理由。 */
export function undoBet(ledger: Ledger, event: UndoEvent): Partial<Ledger> | BetRefusal {
  const bet = ledger.bets.find((b) => b.opId === event.target);
  if (bet === undefined || repeated(ledger, event.opId)) return "invalid";
  if (bet.memberId !== event.memberId) return "notYours";
  const { opId, memberId } = event;
  return {
    coins: { ...ledger.coins, [bet.teamId]: (ledger.coins[bet.teamId] ?? 0) + bet.amount },
    bets: ledger.bets.filter((b) => b !== bet),
    undone: [...ledger.undone, { opId, memberId, teamId: bet.teamId, target: bet.opId }],
  };
}

/**
 * その操作番号で受け付けた操作（置いたチップか、取り消し）と、送った人、知らせるチーム。まだなければ undefined。
 * 操作番号は1つの操作を指すので、置くのも取り消すのも、同じ番号がまた届いたらここで見つけて、やり直さずに同じ結果を返す。
 */
export function doneOp(ledger: Ledger, opId: string): { op: BetOp; memberId: string; teamId: string } | undefined {
  const bet = ledger.bets.find((b) => b.opId === opId);
  if (bet) return { op: { kind: "place", bet }, memberId: bet.memberId, teamId: bet.teamId };
  const undone = ledger.undone.find((each) => each.opId === opId);
  if (undone === undefined) return undefined;
  return { op: { kind: "undo", opId, target: undone.target }, memberId: undone.memberId, teamId: undone.teamId };
}

/** その操作番号の操作を、もう受け付けたか。 */
function repeated(ledger: Ledger, opId: string): boolean {
  return doneOp(ledger, opId) !== undefined;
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
export const addPayouts = (coins: Record<string, number>, payouts: Record<string, number>): Record<string, number> => ({
  ...coins,
  ...Object.fromEntries(Object.entries(payouts).map(([teamId, amount]) => [teamId, (coins[teamId] ?? 0) + amount])),
});
