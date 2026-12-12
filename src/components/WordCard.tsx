import { useAtomValue, useSetAtom } from "jotai/react";
import { memo, useEffect, useRef } from "react";
import type { CSSProperties } from "react";
import { Button } from "react-aria-components";
import * as atoms from "../client/atoms";
import { flyBet } from "../client/effects/flight";
import { duration } from "../client/tokens";
import type { Word } from "../shared/dataset";
import type { PileLayout } from "../client/chip-layout";
import { cardLabel } from "./card-label";
import { ChipPile } from "./ChipPile";
import { heatOf } from "./heat";
import { formatCoins, teamStyle } from "./team";

function personalLabel(amount: number) {
  return amount ? `、あなた ${amount}枚` : "";
}

function PersonalStake({ amount }: { amount: number }) {
  return amount > 0 ? <span className="card-mine">自分 {formatCoins(amount)}</span> : null;
}

const SHAKE: Keyframe[] = [
  { transform: "translateX(0)" },
  { transform: "translateX(-6px)" },
  { transform: "translateX(6px)" },
  { transform: "translateX(-4px)" },
  { transform: "translateX(0)" },
];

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
  const stake = useAtomValue(atoms.cardStake(word.id));
  const shakeId = useAtomValue(atoms.cardRejection(word.id));
  // 開示のあと、当たりは何番目に点灯するか（外れは -1）。開示の前は undefined
  const opened = useAtomValue(atoms.cardOrder(word.id));
  const glow = useAtomValue(atoms.cardGlow(word.id));
  const glowTap = useAtomValue(atoms.glowTap);
  const placeBet = useSetAtom(atoms.placeBet);
  const requestAdmin = useSetAtom(atoms.requestAdmin);
  const card = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (shakeId !== null) card.current?.animate(SHAKE, { duration: duration("--dur-shake") });
  }, [shakeId]);

  // 縁は、いちばん多く賭けたチームが1つならその色で光らせる（並んだときは金なので、チームの色を付けない）
  const { total, lead } = layout;
  // 4文字より長いワードは、文字数で縮める
  const chars = word.text.length;
  const style = {
    "--order": opened ?? 0,
    ...(chars > 4 && { "--chars": chars }),
    ...(glow && { "--glow-delay": `${glow.delayMs}ms` }),
    ...(lead >= 0 && teamStyle(lead)),
  } as CSSProperties;

  return (
    <Button
      ref={card}
      className="card"
      data-word={word.id}
      data-heat={heatOf(word.odds)}
      data-hit={opened === undefined ? undefined : opened >= 0}
      data-bets={glowOf(layout)}
      data-sung={glow === null ? undefined : true}
      data-beat={glow === null ? undefined : glow.count % 2}
      data-long={chars > 4 || undefined}
      style={style}
      isDisabled={glowTap === null ? !live : !glowTap}
      aria-label={cardLabel(word, total, glow?.count ?? 0) + personalLabel(stake)}
      onPress={() => {
        // 司会者の手動発光（F27）
        if (glowTap !== null) {
          requestAdmin({ kind: "manualGlow", wordId: word.id });
          return;
        }
        const placed = placeBet(word.id);
        if (!placed) return;
        // 自チームの山の、次のチップが積まれる場所へ飛ばす。山のチップは飛んだチップが着いてから現れる
        flyBet(card.current!, placed.opId, placed.amount);
        if ("vibrate" in navigator) navigator.vibrate(10);
      }}
    >
      <PersonalStake amount={stake} />
      <span className="card-word">{word.text}</span>
      <span className="card-odds">×{word.odds}</span>
      {/* チップは文字の下の帯に、左下と右下の角から積む（文字には重ねない） */}
      <ChipPile layout={layout} />
      {total > 0 && <span className="card-total">{formatCoins(total)}</span>}
      {/* 発光ごとに作り直して、光り方を頭から流す */}
      {glow && <span key={glow.id} className="card-glow" aria-hidden />}
      {glow && (
        <span key={`count-${glow.count}`} className="card-count" aria-hidden>
          ♪{glow.count}
        </span>
      )}
    </Button>
  );
});
