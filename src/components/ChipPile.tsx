import { memo, useMemo, type CSSProperties } from "react";
import { CARD_BUDGET, layoutPile, type PileChip } from "../client/chip-layout";
import { teamStyle } from "./team";

const place = (x: number, y: number) => ({ "--x": x, "--y": y }) as CSSProperties;

/**
 * カードの上に積むチップの山。置き場所は chip-layout.ts の layoutPile で決め、ここでは絵を並べるだけ。
 * 置き場所は描くたびに計算し、atom には持たない（atom はカードに置かれたチップをそのまま渡す）。
 * チームごとに、次のチップが積まれる場所（最後の列のいちばん上）に `data-pile-team` の目印を置く。チップを飛ばす演出の行き先。
 * チップの `data-key`（置いたときの opId）は、飛んだチップが着くまで山のチップを隠すのに使う（effects/flight.ts）。
 */
export const ChipPile = memo(function ChipPile({
  chips,
  teamIds,
}: {
  chips: readonly PileChip[];
  teamIds: readonly string[];
}) {
  const { chips: placed, columns } = useMemo(() => layoutPile(chips, teamIds), [chips, teamIds]);
  return (
    <div className="pile" style={{ "--pile-width": CARD_BUDGET.width } as CSSProperties} aria-hidden>
      {columns.map((column) => (
        <i
          key={column.key}
          className="pile-base"
          style={{ ...place(column.x, column.y), ...teamStyle(column.team), "--w": column.w } as CSSProperties}
        />
      ))}
      {placed.map((chip) => (
        <i
          key={chip.key}
          className={`pile-chip chip-${chip.denom}`}
          data-key={chip.key}
          data-pending={chip.pending || undefined}
          style={
            {
              ...place(chip.x, chip.y),
              ...teamStyle(chip.team),
              "--w": chip.w,
              "--h": chip.h,
              "--r": `${chip.rotation}deg`,
            } as CSSProperties
          }
        />
      ))}
      {columns
        .filter((column) => column.last)
        .map((column) => (
          <span
            key={column.teamId}
            className="pile-land"
            data-pile-team={column.teamId}
            style={place(column.x, column.top)}
          />
        ))}
    </div>
  );
});
