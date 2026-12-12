import type { Bet } from "../shared/protocol";
import type { PendingOp } from "./flows";

/** 練習でチームを移った場合も、本人のチップは明細に残す。 */
export function rowsFor(
  all: readonly Bet[],
  own: string | null,
  team: string | undefined,
  undo: ReadonlySet<string>,
  pending: readonly PendingOp[],
): (Pick<Bet, "wordId" | "amount" | "opId"> & { memberId: string | null; mine: boolean; status: string })[] {
  return [
    ...all
      .filter((bet) => bet.teamId === team || bet.memberId === own)
      .map((bet) => ({
        ...bet,
        mine: bet.memberId === own,
        status: undo.has(bet.opId) ? "返還中" : "",
      })),
    ...pending.flatMap((op) => (op.kind === "place" ? [{ ...op, memberId: own, mine: true, status: "送信中" }] : [])),
  ];
}

export function personalTotals(rows: ReturnType<typeof rowsFor>): { total: number; words: Map<string, number> } {
  const words = new Map<string, number>();
  let total = 0;
  for (const { mine, amount, wordId } of rows) {
    if (mine) {
      total += amount;
      words.set(wordId, (words.get(wordId) ?? 0) + amount);
    }
  }
  return { total, words };
}

export function refundText(all: readonly Bet[]): string {
  const teams = new Set(all.map((bet) => bet.teamId));
  const people = new Set(all.map((bet) => bet.memberId));
  const total = all.reduce((sum, bet) => sum + bet.amount, 0);
  return `現在${teams.size}チーム・${people.size}人の合計${total.toLocaleString("ja-JP")}枚です。中断までの全BETを返還し、同期をリセットします。この操作は取り消せません。`;
}
