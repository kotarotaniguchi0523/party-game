import { memo, useMemo, type CSSProperties, type ReactNode } from "react";
import { layoutHoard, type HoardItem } from "../client/coin-layout";
import { teamStyle } from "./team";

const placeOf = (item: HoardItem) => ({ "--x": item.x, "--y": item.y, "--r": `${item.rotation}deg` }) as CSSProperties;

function Item({ item }: { item: HoardItem }) {
  if (item.kind === "pillar")
    return <i className="hoard-pillar" style={{ ...placeOf(item), "--n": item.n } as CSSProperties} />;
  if (item.kind === "coin")
    return <i className="hoard-coin" data-face={item.face || undefined} style={placeOf(item)} />;
  return (
    <i
      className={`hoard-chip chip-${item.denom}`}
      style={{ ...placeOf(item), "--w": item.w, "--h": item.h } as CSSProperties}
    />
  );
}

/**
 * 金貨の山の飾り。左右の端に金貨の柱と崩れた山を置き、`children` の後ろに敷く。置き方は coin-layout.ts の layoutHoard。
 * 飾りは読み上げず、タップも通す。動かさないので、描いたあとの手間はかからない。
 * `level` は山の大きさ（1〜5、0 なら置かない）で、高い柱が入る分だけ、この塊の高さを取る。`team` はチップの色（チームの並び順）。
 */
export const CoinHoard = memo(function CoinHoard({
  seed,
  level,
  team,
  className,
  children,
}: {
  seed: string;
  level: number;
  team?: number;
  className?: string;
  children?: ReactNode;
}) {
  const sides = useMemo(
    () => [layoutHoard(`${seed}:L`, level), layoutHoard(`${seed}:R`, level)] as const,
    [seed, level],
  );
  const height = Math.max(sides[0].height, sides[1].height);
  return (
    <div
      className={`hoard-host ${className ?? ""}`}
      style={{ "--hoard-height": height, ...(team !== undefined && teamStyle(team)) } as CSSProperties}
    >
      {level > 0 && (
        <div className="hoard" aria-hidden>
          {sides.map((side, i) => (
            <div key={i} className="hoard-side" data-side={i === 0 ? "left" : "right"}>
              {side.items.map((item) => (
                <Item key={item.key} item={item} />
              ))}
            </div>
          ))}
        </div>
      )}
      {children}
    </div>
  );
});
