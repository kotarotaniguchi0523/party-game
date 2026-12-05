import type { CSSProperties, ReactNode } from "react";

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

/** トップの金貨の山（片側）: 柱2本と、寝た金貨、立てかけた金貨。x と y は金貨の直径が単位（styles の .hoard-side）。 */
const TOP_HOARD = [
  { kind: "pillar", x: 0.2, y: 0.25, n: 10, r: 0 },
  { kind: "pillar", x: 0.85, y: 0.08, n: 5, r: 0 },
  { kind: "face", x: 1.35, y: 0, n: 0, r: -18 },
  { kind: "coin", x: 1.7, y: -0.05, n: 0, r: 12 },
] as const;

/**
 * トップの小さな金貨の山。決まった形なので、置き方の計算（coin-layout.ts と CoinHoard）は使わない（最初に読む JS を増やさない）。
 * 結果の画面の山と同じ絵と styles で描き、`children` の後ろに敷く。
 */
export function TopHoard({ children }: { children: ReactNode }) {
  return (
    <div className="hoard-host hero-hoard" style={{ "--hoard-height": 2.2 } as CSSProperties}>
      <div className="hoard" aria-hidden>
        {(["left", "right"] as const).map((side) => (
          <div key={side} className="hoard-side" data-side={side}>
            {TOP_HOARD.map(({ kind, x, y, n, r }) => (
              <i
                key={x}
                className={kind === "pillar" ? "hoard-pillar" : "hoard-coin"}
                data-face={kind === "face" || undefined}
                style={{ "--x": x, "--y": y, "--n": n, "--r": `${r}deg` } as CSSProperties}
              />
            ))}
          </div>
        ))}
      </div>
      {children}
    </div>
  );
}
