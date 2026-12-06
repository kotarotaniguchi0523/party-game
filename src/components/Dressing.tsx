import type { CSSProperties, ReactNode } from "react";
import type { HoardItem } from "../client/coin-layout";
import { teamStyle } from "./team";

/** 舞台の飾り。左右の上の角に引いた幕、真ん中にシャンデリアか光。読み上げず、タップも通す。 */
export function StageDressing({ chandelier = false }: { chandelier?: boolean }) {
  return (
    <div className="stage-dressing" aria-hidden>
      <i className="curtain" />
      <i className="curtain" data-side="right" />
      {chandelier ? <i className="chandelier" /> : <i className="stage-glow" />}
    </div>
  );
}

/** 金の縁や見出しのまわりにまたたく光の粒（6つ）。置き場所は styles の .sparkles。 */
export function Sparkles() {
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

/** 決まった形の山に置くものの場所（金貨の直径が単位）。 */
const at = (x: number, y: number, rotation = 0) => ({ key: `${x},${y}`, x, y, rotation });
/** 飾りのチップの形（chip-layout.ts の CHIP_SHAPE と chipHeight。test/coin-layout.test.ts で確かめる）。 */
const CHIP_50 = { kind: "chip", denom: 50, w: 0.92, h: 0.58 } as const;
const CHIP_100 = { kind: "chip", denom: 100, w: 1, h: 0.64 } as const;
const CHIP_500 = { kind: "chip", denom: 500, w: 1.06, h: 0.71 } as const;

/** トップの金貨の山（片側）: 柱2本と、寝た金貨、立てかけた金貨。 */
export const TOP_HOARD: readonly HoardItem[] = [
  { kind: "pillar", n: 10, ...at(0.2, 0.25) },
  { kind: "pillar", n: 5, ...at(0.85, 0.08) },
  { kind: "coin", face: true, ...at(1.35, 0, -18) },
  { kind: "coin", ...at(1.7, -0.05, 12) },
];

/** トップの作る、入るの札の両脇の山（片側）: チップの山と金貨の柱。札の後ろから端だけがのぞく。 */
export const EDGE_HOARD: readonly HoardItem[] = [
  { ...CHIP_500, ...at(0.35, 0) },
  { ...CHIP_500, ...at(0.37, 0.21, 5) },
  { ...CHIP_500, ...at(0.34, 0.42, -4) },
  { kind: "pillar", n: 9, ...at(0.95, 0.1) },
  { kind: "coin", face: true, ...at(0.4, 1.1, -20) },
];

/** 盤面の足もとの山（片側）: 金貨の柱と、チームの色のチップの山、寝た金貨。足もとは下の帯の後ろに隠れる（y が負）。 */
export const FOOT_HOARD: readonly HoardItem[] = [
  { kind: "pillar", n: 12, ...at(0.25, -0.4) },
  { ...CHIP_500, ...at(0.95, -0.5) },
  { ...CHIP_500, ...at(0.97, -0.29, 4) },
  { ...CHIP_500, ...at(0.94, -0.08, -3) },
  { kind: "pillar", n: 6, ...at(1.6, -0.45) },
  { kind: "coin", ...at(2.15, -0.3, 14) },
  { kind: "coin", face: true, ...at(2.5, -0.4, -16) },
];

/** ロビーのチームの札の右下の角の山: 金貨の小さな柱と寝た金貨、チームの色のチップを3枚。 */
export const LOBBY_HOARD: readonly HoardItem[] = [
  { kind: "pillar", n: 4, ...at(0.75, 0.05) },
  { kind: "coin", ...at(1.4, -0.1, 12) },
  { ...CHIP_50, ...at(2.15, -0.05) },
  { ...CHIP_100, ...at(2.16, 0.12, 4) },
  { ...CHIP_500, ...at(2.14, 0.3, -3) },
];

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
}) {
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
                <div key={i === 0 ? "left" : "right"} className="hoard-side" data-side={i === 0 ? "left" : "right"}>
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
