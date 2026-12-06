import { memo, useMemo } from "react";
import type { ReactNode } from "react";
import { layoutHoard } from "../client/coin-layout";
import { Hoard } from "./Dressing";

/**
 * 結果の画面の金貨の山。左右の端の置き方を coin-layout.ts の layoutHoard で決めて、Hoard で `children` の後ろに敷く。
 * `level` は山の大きさ（1〜5、0 なら置かない）。`team` はチップの色（チームの並び順）。
 */
export const CoinHoard = memo(function CoinHoard({
  seed,
  level,
  team,
  className = "",
  children,
}: {
  seed: string;
  level: number;
  team?: number;
  className?: string;
  children?: ReactNode;
}) {
  const [left, right] = useMemo(
    () => [layoutHoard(`${seed}:L`, level), layoutHoard(`${seed}:R`, level)],
    [seed, level],
  );
  return (
    <Hoard
      sides={[left.items, right.items]}
      height={Math.max(left.height, right.height)}
      team={team}
      className={className}
    >
      {children}
    </Hoard>
  );
});
