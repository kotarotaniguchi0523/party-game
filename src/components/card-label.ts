import type { Word } from "../shared/dataset";

/** カードの読み上げ（歌われた回数は F26）。 */
export const cardLabel = (word: Pick<Word, "text" | "odds">, total: number, sung: number): string =>
  `${word.text} ${word.odds}倍${total > 0 ? `、賭け ${total}枚` : ""}${sung > 0 ? `、${sung}回歌われました` : ""}`;
