import type { CSSProperties, JSX, ReactNode } from "react";
import type { HoardItem } from "../client/coin-layout";
import { CHIPS } from "../shared/rules";
import { teamStyle } from "./team";

/** 舞台の飾り。左右の上の角に引いた幕、真ん中にシャンデリアか光。読み上げず、タップも通す。 */
export function StageDressing({ chandelier = false }: { chandelier?: boolean }): JSX.Element {
  return (
    <div className="stage-dressing" aria-hidden>
      <i className="curtain" />
      <i className="curtain" data-side="right" />
      {chandelier ? <i className="chandelier" /> : <i className="stage-glow" />}
    </div>
  );
}

export function HeroChips(): JSX.Element {
  return (
    <div className="hero-chips" aria-hidden>
      {CHIPS.map((amount) => (
        <i key={amount} className={`chip-face chip-${amount}`} />
      ))}
    </div>
  );
}

/** 金の縁や見出しのまわりにまたたく光の粒（6つ）。置き場所は styles の .sparkles。 */
export function Sparkles(): JSX.Element {
  return (
    <span className="sparkles" aria-hidden>
      <i />
      <i />
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

/** `sides` の並び（左、右）の名前。styles の data-side で、右は左を鏡に映す。 */
const SIDE_NAMES = ["left", "right"] as const;

const placeOf = (item: HoardItem) => ({ "--x": item.x, "--y": item.y, "--r": `${item.rotation}deg` }) as CSSProperties;

function Item({ item }: { item: HoardItem }) {
  if (item.kind === "pillar") {
    return <i className="hoard-pillar" style={{ ...placeOf(item), "--n": item.n } as CSSProperties} />;
  }
  if (item.kind === "coin") {
    return <i className="hoard-coin" data-face={item.face || undefined} style={placeOf(item)} />;
  }
  return (
    <i
      className={`hoard-chip chip-${item.denom}`}
      style={{ ...placeOf(item), "--w": item.w, "--h": item.h } as CSSProperties}
    />
  );
}

/**
 * 金貨の山の飾り。左右の端（`sides` の左と右。右は左を鏡に映した置き方）に置き、`children` の後ろに敷く。
 * 飾りは読み上げず、タップも通す。動かさないので、描いたあとの手間はかからない。
 * `height` は山の高さ（金貨の直径が単位）で、高い柱が入る分だけ、この塊の高さを取る。`team` はチップの色（チームの並び順）。
 * 置き方の計算（coin-layout.ts の layoutHoard）は CoinHoard が持ち、ここは並べるだけ（トップで最初に読む JS を増やさない）。
 */
export function Hoard({
  sides,
  height,
  team,
  className,
  children,
}: {
  sides: readonly [left: readonly HoardItem[], right: readonly HoardItem[]];
  height: number;
  team?: number;
  className: string;
  children?: ReactNode;
}): JSX.Element {
  return (
    <div
      className={`hoard-host ${className}`}
      style={{ "--hoard-height": height, ...(team !== undefined && teamStyle(team)) } as CSSProperties}
    >
      {sides.some((items) => items.length > 0) && (
        <div className="hoard" aria-hidden>
          {sides.map(
            (items, i) =>
              items.length > 0 && (
                <div key={SIDE_NAMES[i]} className="hoard-side" data-side={SIDE_NAMES[i]}>
                  {items.map((item) => (
                    <Item key={item.key} item={item} />
                  ))}
                </div>
              ),
          )}
        </div>
      )}
      {children}
    </div>
  );
}
