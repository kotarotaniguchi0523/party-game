import type { AdminAction, BetRejectReason } from "../shared/protocol";
/** 確認ダイアログを挟む大事な操作と、そこで聞くこと。 */
export const CONFIRM_QUESTION: Partial<Record<AdminAction["kind"], string>> = {
  abort: "この曲のBETをやり直しますか？",
  reveal: "答え合わせを行いますか？",
  syncEnd: "自動同期を終了し、以降は手動で光らせますか？",
  final: "最終結果へ進みますか？",
  end: "ゲームを終了して、最終結果を出しますか？",
  playAgain: "現在の結果をリセットして、同じメンバーでもう一度遊びますか？",
  close: "ルームを閉じますか？",
};
/** 確認する操作のうち、司会者モードの「取り消し」で戻せないもの。 */
export const NO_UNDO: ReadonlySet<AdminAction["kind"]> = new Set(["abort", "syncEnd", "playAgain", "close"]);

export const BET_REJECTED = {
  insufficient: "コインが足りません",
  closed: "受付は終わりました",
  notYours: "他の人のチップは取り消せません",
  invalid: "賭けられませんでした",
} as const;
export const ADMIN_REJECTED = {
  stale: "すでに次の状態に進んでいます",
  invalid: "現在はその操作を行えません",
  notHost: "司会者が交代しました",
} as const;

export function betFailure(kind: "place" | "undo", reason: BetRejectReason): string {
  return kind === "undo" && reason === "invalid" ? "このチップはもう戻せません" : BET_REJECTED[reason];
}
