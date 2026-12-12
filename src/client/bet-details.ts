import type { Bet } from "../shared/protocol";
import type { PendingOp } from "./flows";

type Word = { id: string; text: string };

/** データセットが届く前（盤面が空）は ID を出す。 */
const wordText = (words: readonly Word[], wordId: string): string =>
  words.find((word) => word.id === wordId)?.text ?? wordId;

/** 練習でチームを移った場合も、本人のチップは明細に残す。 */
export function rowsFor(
  all: readonly Bet[],
  { own, team }: { own: string | null; team: string | undefined },
  undo: ReadonlySet<string>,
  pending: readonly PendingOp[],
  words: readonly Word[],
): (Pick<Bet, "wordId" | "amount" | "opId"> & {
  memberId: string | null;
  mine: boolean;
  status: string;
  text: string;
})[] {
  return [
    ...all
      .filter((bet) => bet.teamId === team || bet.memberId === own)
      .map((bet) => ({
        ...bet,
        mine: bet.memberId === own,
        status: undo.has(bet.opId) ? "返還中" : "",
      })),
    ...pending.flatMap((op) => (op.kind === "place" ? [{ ...op, memberId: own, mine: true, status: "送信中" }] : [])),
  ].map((row) => ({ ...row, text: wordText(words, row.wordId) }));
}

export function undoTargetOf(
  words: readonly Word[],
  pending: readonly PendingOp[],
  last: Bet | null,
): { text: string; amount: number; sending: boolean } | null {
  const sending = pending.findLast((op) => op.kind === "place");
  const chip = sending ?? last;
  return chip && { text: wordText(words, chip.wordId), amount: chip.amount, sending: sending !== undefined };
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
