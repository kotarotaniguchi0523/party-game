import { useAtomValue } from "jotai/react";
import { useEffect, useEffectEvent, useRef } from "react";
import type { JSX } from "react";
import * as atoms from "../client/atoms";
import { duration } from "../client/tokens";
import { useReducedMotion } from "../client/hooks";
import { formatCoins, formatDelta, teamStyle } from "./team";

/** 全チームの順位と残高。`deltas` があればこの曲の増減を添え、残高を数え上げて見せる。 */
export function RankingTable({ deltas }: { deltas?: Record<string, number> }): JSX.Element {
  const ranking = useAtomValue(atoms.ranking);
  return (
    <ol className="ranking">
      {ranking.map(({ team, rank, color, mine }) => {
        const delta = deltas?.[team.id] ?? 0;
        return (
          <li key={team.id} style={teamStyle(color)} data-rank={rank} data-mine={mine || undefined}>
            <span className="ranking-rank">{rank}位</span>
            <span className="ranking-name">{team.name}</span>
            {deltas && (
              <span className="ranking-delta" data-sign={Math.sign(delta)}>
                {formatDelta(delta)}
              </span>
            )}
            <span className="ranking-coins">
              {deltas ? <CountUp from={team.coins - delta} to={team.coins} /> : formatCoins(team.coins)}
              <small>枚</small>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** 残高が回りながら増えていく。結果を少し見せてから数え始める。描き直しを起こさないよう、数字は DOM に直接書く。 */
export function CountUp({ from, to }: { from: number; to: number }): JSX.Element {
  const ref = useRef<HTMLSpanElement>(null);
  // 数え始めるときの設定で決める（数えている途中や数え終えたあとに設定を変えても、数え直さない）
  const reducedMotion = useReducedMotion();
  const still = useEffectEvent(() => reducedMotion);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (from === to || still()) {
      element.textContent = formatCoins(to);
      return;
    }
    let frame = 0;
    const length = duration("--dur-count");
    const delay = setTimeout(() => {
      const start = performance.now();
      frame = requestAnimationFrame(function step(now) {
        const t = Math.min(1, Math.max(0, (now - start) / length));
        element.textContent = formatCoins(Math.round(from + (to - from) * (1 - (1 - t) ** 3)));
        if (t < 1) frame = requestAnimationFrame(step);
      });
    }, duration("--dur-count-delay"));
    return () => {
      clearTimeout(delay);
      cancelAnimationFrame(frame);
    };
  }, [from, to]);
  return <span ref={ref}>{formatCoins(from)}</span>;
}
