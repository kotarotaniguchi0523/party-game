import { useAtomValue, useSetAtom } from "jotai/react";
import { memo, useEffect, useRef } from "react";
import type { CSSProperties } from "react";
import { Button } from "react-aria-components";
import * as atoms from "../client/atoms";
import { flyBet } from "../client/effects/flight";
import { duration } from "../client/tokens";
import type { Word } from "../shared/dataset";
import type { PileLayout } from "../client/chip-layout";
import { ChipPile } from "./ChipPile";
import { formatCoins, teamStyle } from "./team";

const SHAKE: Keyframe[] = [
  { transform: "translateX(0)" },
  { transform: "translateX(-6px)" },
  { transform: "translateX(6px)" },
  { transform: "translateX(-4px)" },
  { transform: "translateX(0)" },
];

/** オッズが高いほど熱い色（0〜4）。2倍ごとに1段上げる。 */
const heatOf = (odds: number) => Math.min(4, Math.floor(Math.log2(odds)));

/**
 * カードの縁の光り方。いちばん多く賭けたチームが1つならその色（team）、並べば金（tie）。賭けがなければ光らせない。
 */
function glowOf({ total, lead }: PileLayout): "team" | "tie" | undefined {
  if (total === 0) return undefined;
  return lead < 0 ? "tie" : "team";
}

type Props = {
  word: Word;
  /** タップで賭けられる。 */
  live: boolean;
};

/**
 * 盤面のワードのカード1枚。自分のカードの山（atoms.cardPile）、却下の印、開示の順番だけを読むので、
 * ほかのカードが変わっても描き直さない。
 */
export const WordCard = memo(function WordCard({ word, live }: Props) {
  const layout = useAtomValue(atoms.cardPile(word.id));
  const shakeId = useAtomValue(atoms.cardRejection(word.id));
  // 開示のあと、当たりは何番目に点灯するか（外れは -1）。開示の前は undefined
  const opened = useAtomValue(atoms.cardOrder(word.id));
  const placeBet = useSetAtom(atoms.placeBet);
  const card = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (shakeId !== null) card.current?.animate(SHAKE, { duration: duration("--dur-shake") });
  }, [shakeId]);

  // 縁は、いちばん多く賭けたチームが1つならその色で光らせる（並んだときは金なので、チームの色を付けない）
  const { total, lead } = layout;

  return (
    <Button
      ref={card}
      className="card"
      data-word={word.id}
      data-heat={heatOf(word.odds)}
      data-hit={opened === undefined ? undefined : opened >= 0}
      data-bets={glowOf(layout)}
      style={{ "--order": opened ?? 0, ...(lead >= 0 && teamStyle(lead)) } as CSSProperties}
      isDisabled={!live}
      aria-label={`${word.text} ${word.odds}倍${total > 0 ? `、賭け ${total}枚` : ""}`}
      onPress={() => {
        const placed = placeBet(word.id);
        if (!placed) return;
        // 自チームの山の、次のチップが積まれる場所へ飛ばす。山のチップは飛んだチップが着いてから現れる
        flyBet(card.current!, placed.opId, placed.amount);
        if ("vibrate" in navigator) navigator.vibrate(10);
      }}
    >
      <span className="card-word">{word.text}</span>
      <span className="card-odds">×{word.odds}</span>
      {/* チップは文字の下の帯に、左下と右下の角から積む（文字には重ねない） */}
      <ChipPile layout={layout} />
      {total > 0 && <span className="card-total">{formatCoins(total)}</span>}
    </Button>
  );
});
