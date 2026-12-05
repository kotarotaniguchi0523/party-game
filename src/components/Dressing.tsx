import type { CSSProperties, ReactNode } from "react";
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

type SmallItem = { kind: "pillar" | "coin" | "face" | "chip"; x: number; y: number; n: number; r: number };

/** トップの金貨の山（片側）: 柱2本と、寝た金貨、立てかけた金貨。x と y は金貨の直径が単位（styles の .hoard-side）。 */
export const TOP_HOARD: readonly SmallItem[] = [
  { kind: "pillar", x: 0.2, y: 0.25, n: 10, r: 0 },
  { kind: "pillar", x: 0.85, y: 0.08, n: 5, r: 0 },
  { kind: "face", x: 1.35, y: 0, n: 0, r: -18 },
  { kind: "coin", x: 1.7, y: -0.05, n: 0, r: 12 },
];

/** トップの作る、入るの札の両脇の山（片側）: チップの山と金貨の柱。札の後ろから端だけがのぞく。 */
export const EDGE_HOARD: readonly SmallItem[] = [
  { kind: "chip", x: 0.35, y: 0, n: 0, r: 0 },
  { kind: "chip", x: 0.37, y: 0.21, n: 0, r: 5 },
  { kind: "chip", x: 0.34, y: 0.42, n: 0, r: -4 },
  { kind: "pillar", x: 0.95, y: 0.1, n: 9, r: 0 },
  { kind: "face", x: 0.4, y: 1.1, n: 0, r: -20 },
];

/** 盤面の足もとの山（片側）: 金貨の柱と、チームの色のチップの山、寝た金貨。足もとは下の帯の後ろに隠れる（y が負）。 */
export const FOOT_HOARD: readonly SmallItem[] = [
  { kind: "pillar", x: 0.25, y: -0.4, n: 12, r: 0 },
  { kind: "chip", x: 0.95, y: -0.5, n: 0, r: 0 },
  { kind: "chip", x: 0.97, y: -0.29, n: 0, r: 4 },
  { kind: "chip", x: 0.94, y: -0.08, n: 0, r: -3 },
  { kind: "pillar", x: 1.6, y: -0.45, n: 6, r: 0 },
  { kind: "coin", x: 2.15, y: -0.3, n: 0, r: 14 },
  { kind: "face", x: 2.5, y: -0.4, n: 0, r: -16 },
];

const CLASS: Record<SmallItem["kind"], string> = {
  pillar: "hoard-pillar",
  coin: "hoard-coin",
  face: "hoard-coin",
  chip: "hoard-chip chip-500",
};

/**
 * 決まった形の小さな金貨の山（トップと盤面の足もと）。置き方の計算（coin-layout.ts と CoinHoard）は使わない（最初に読む JS を増やさない）。
 * 結果の画面の山と同じ絵と styles で左右に描き、`children` の後ろに敷く。
 */
export function SmallHoard({
  items,
  height,
  className,
  team,
  children,
}: {
  items: readonly SmallItem[];
  height: number;
  className: string;
  /** チップの色（チームの並び順）。 */
  team?: number;
  children?: ReactNode;
}) {
  return (
    <div
      className={`hoard-host ${className}`}
      style={{ "--hoard-height": height, ...(team !== undefined && teamStyle(team)) } as CSSProperties}
    >
      <div className="hoard" aria-hidden>
        {(["left", "right"] as const).map((side) => (
          <div key={side} className="hoard-side" data-side={side}>
            {items.map(({ kind, x, y, n, r }) => (
              <i
                key={`${kind}${x}${y}`}
                className={CLASS[kind]}
                data-face={kind === "face" || undefined}
                // チップは 500 の形（chip-layout.ts の CHIP_SHAPE: 直径 1.06、縁 0.18）
                style={{ "--x": x, "--y": y, "--n": n, "--r": `${r}deg`, "--w": 1.06, "--h": 0.71 } as CSSProperties}
              />
            ))}
          </div>
        ))}
      </div>
      {children}
    </div>
  );
}
