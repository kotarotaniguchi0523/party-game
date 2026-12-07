import { memo } from "react";
import type { CSSProperties } from "react";
import { CARD_BUDGET } from "../client/chip-layout";
import type { PileLayout } from "../client/chip-layout";
import { teamStyle } from "./team";

const place = (x: number, y: number) => ({ "--x": x, "--y": y }) as CSSProperties;
/** 山の広さ（チップの直径が単位）は chip-layout.ts の CARD_BUDGET から styles に渡す。 */
const BUDGET = { "--pile-card": CARD_BUDGET.card, "--pile-height": CARD_BUDGET.height } as CSSProperties;

/**
 * カードの下の帯に積むチップの山。置き場所は chip-layout.ts の layoutPile で決め（atoms.cardPile が計算する）、ここでは絵を並べるだけ。
 * 自チームの次のチップが積まれる場所に `pile-land` の目印を置く（カードに1つだけ）。チップを飛ばす演出の行き先で、
 * まだ山がなければ、最初のチップが立つ列の足もと。
 * チップの `data-key`（置いたときの opId）は、飛んだチップが着くまで山のチップを隠すのに使う（effects/flight.ts）。
 */
export const ChipPile = memo(function ChipPile({ layout }: { layout: PileLayout }) {
  const { chips, columns, loose, landing } = layout;
  return (
    <div className="pile" style={BUDGET} aria-hidden>
      {columns.map((column) => (
        <i
          key={column.key}
          className="pile-base"
          style={{ ...place(column.x, column.y), "--w": column.w } as CSSProperties}
        />
      ))}
      {chips.map((chip) => (
        <i
          key={chip.key}
          className={`pile-chip chip-${chip.denom}`}
          data-key={chip.unit}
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
      {loose.map((item) => (
        <i
          key={item.key}
          className={item.kind === "chip" ? "pile-chip chip-100" : "pile-coin"}
          style={
            {
              ...place(item.x, item.y),
              ...teamStyle(item.team),
              "--w": item.w,
              "--h": item.kind === "chip" ? item.h : undefined,
              "--r": `${item.rotation}deg`,
            } as CSSProperties
          }
        />
      ))}
      {landing && <span className="pile-land" style={place(landing.x, landing.y)} />}
    </div>
  );
});
