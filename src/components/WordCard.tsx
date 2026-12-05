import { useAtomValue, useSetAtom } from "jotai/react";
import { memo, useEffect, useMemo, useRef, type CSSProperties } from "react";
import { Button } from "react-aria-components";
import * as atoms from "../client/atoms";
import { layoutPile } from "../client/chip-layout";
import { flyBet } from "../client/effects/flight";
import { duration } from "../client/tokens";
import type { Word } from "../shared/dataset";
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

type Props = {
  word: Word;
  /** 自チーム。山に、自チームの次のチップが積まれる場所の目印を置く。 */
  myTeamId?: string;
  /** タップで賭けられる。 */
  live: boolean;
  /** 開示のあと、当たりなら true、外れなら false。開示の前は undefined。 */
  hit?: boolean;
  /** 当たりのカードを順に点灯させる順番。 */
  order?: number;
};

/**
 * 盤面のワードのカード1枚。自分のカードに積まれたチップだけを読むので、ほかのカードが変わっても描き直さない。
 * チップの置き場所（chip-layout.ts の layoutPile）は描くたびに計算し、atom には持たない。
 */
export const WordCard = memo(function WordCard({ word, myTeamId, live, hit, order = 0 }: Props) {
  const stack = useAtomValue(atoms.cardStack(word.id));
  const teamIds = useAtomValue(atoms.teamIds);
  const shakeId = useAtomValue(atoms.cardRejection(word.id));
  const placeBet = useSetAtom(atoms.placeBet);
  const card = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (shakeId !== null) card.current?.animate(SHAKE, { duration: duration("--dur-shake") });
  }, [shakeId]);

  // カードの縁は、いちばん多く賭けたチームの色で光らせる。いちばん多いチームが並べば金
  const layout = useMemo(() => layoutPile(stack, teamIds, myTeamId), [stack, teamIds, myTeamId]);
  const { total, lead } = layout;

  return (
    <Button
      ref={card}
      className="card"
      data-word={word.id}
      data-heat={heatOf(word.odds)}
      data-hit={hit}
      data-bets={total === 0 ? undefined : lead < 0 ? "tie" : "team"}
      style={{ "--order": order, ...(lead >= 0 && teamStyle(lead)) } as CSSProperties}
      isDisabled={!live}
      aria-label={`${word.text} ${word.odds}倍${total > 0 ? `、賭け ${total}枚` : ""}`}
      onPress={() => {
        const placed = placeBet(word.id);
        if (!placed) return;
        // 自チームの山の、次のチップが積まれる場所へ飛ばす。山のチップは飛んだチップが着いてから現れる
        flyBet(card.current!, placed.teamId, placed.opId, placed.amount);
        if ("vibrate" in navigator) navigator.vibrate(10);
      }}
    >
      <span className="card-word">{word.text}</span>
      <span className="card-odds">×{word.odds}</span>
      {/* チップは文字の下の帯に、左下と右下の角から積む（文字には重ねない） */}
      <ChipPile layout={layout} teamId={myTeamId} />
      {total > 0 && <span className="card-total">{formatCoins(total)}</span>}
    </Button>
  );
});
