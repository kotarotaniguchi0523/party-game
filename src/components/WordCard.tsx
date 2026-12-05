import { useAtomValue, useSetAtom, useStore } from "jotai/react";
import { memo, useEffect, useRef, type CSSProperties } from "react";
import { Button } from "react-aria-components";
import * as atoms from "../client/atoms";
import { flyChip } from "../client/effects/flight";
import { playChip } from "../client/effects/sound";
import { duration } from "../client/tokens";
import type { Word } from "../shared/dataset";
import { ChipPile } from "./ChipPile";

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
  /** タップで賭けられる。 */
  live: boolean;
  /** 開示のあと、当たりなら true、外れなら false。開示の前は undefined。 */
  hit?: boolean;
  /** 当たりのカードを順に点灯させる順番。 */
  order?: number;
};

/** 盤面のワードのカード1枚。自分のカードに積まれたチップだけを読むので、ほかのカードが変わっても描き直さない。 */
export const WordCard = memo(function WordCard({ word, live, hit, order = 0 }: Props) {
  const store = useStore();
  const stack = useAtomValue(atoms.cardStack(word.id));
  const teamIds = useAtomValue(atoms.teamIds);
  const shakeId = useAtomValue(atoms.cardRejection(word.id));
  const placeBet = useSetAtom(atoms.placeBet);
  const card = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (shakeId !== null) card.current?.animate(SHAKE, { duration: duration("--dur-shake") });
  }, [shakeId]);

  const total = stack.reduce((sum, chip) => sum + chip.amount, 0);

  return (
    <Button
      ref={card}
      className="card"
      data-word={word.id}
      data-heat={heatOf(word.odds)}
      data-hit={hit}
      style={{ "--order": order } as CSSProperties}
      isDisabled={!live}
      aria-label={`${word.text} ${word.odds}倍${total > 0 ? `、賭け ${total}枚` : ""}`}
      onPress={() => {
        const amount = store.get(atoms.selectedChip);
        if (!placeBet(word.id)) return;
        // 自チームの山の、次のチップが積まれる場所へ飛ばす。まだ山がなければカードの上の辺へ
        const from = document.querySelector(".chip[data-selected]");
        const pile = card.current?.querySelector(".pile");
        const to = pile?.querySelector(`[data-pile-team="${store.get(atoms.me)?.teamId}"]`) ?? pile;
        if (from && to) flyChip(from, to, amount);
        playChip();
        if ("vibrate" in navigator) navigator.vibrate(10);
      }}
    >
      {/* チップはカードの上の辺から上へ積む。押した指の下に隠れないようにするため */}
      <ChipPile chips={stack} teamIds={teamIds} />
      <span className="card-word">{word.text}</span>
      <span className="card-odds">×{word.odds}</span>
      {total > 0 && <span className="card-total">{total.toLocaleString()}</span>}
    </Button>
  );
});
