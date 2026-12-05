import { useAtomValue } from "jotai/react";
import { useEffect, useRef } from "react";
import * as atoms from "../client/atoms";
import { prefersReducedMotion } from "../client/effects/flight";
import { bindEffect, runEffect } from "../client/effects/runner";
import { playFanfare } from "../client/effects/sound";
import { datasetOf } from "../shared/dataset";
import { RankingTable } from "./RankingTable";
import { formatDelta, teamStyle } from "./team";

/** S7 最終結果。優勝チームを大きく出し、順位と最終コイン、最高配当ワード、1ラウンドでいちばん増えたチームを添える。 */
export function FinalResult() {
  const view = useAtomValue(atoms.snapshot)!;
  const ranking = useAtomValue(atoms.ranking);
  const datasets = useAtomValue(atoms.data);
  const myTeam = useAtomValue(atoms.myTeam);
  const celebrate = useAtomValue(atoms.finale);
  const winners = ranking.filter(({ rank }) => rank === 1);
  const teamName = (id: string) => view.teams.find((team) => team.id === id)?.name ?? "";
  const bestHit = view.final?.bestHit;
  const bestRound = view.final?.bestRound;
  const hitWord = bestHit && datasetOf(datasets, bestHit.artistId)?.words.find((w) => w.id === bestHit.wordId);
  return (
    <main className="screen final">
      {view.phase === "closed" && <p className="closed-note">このルームは閉じました。結果だけ見られます。</p>}
      <section className="winner" data-celebrate={celebrate || undefined}>
        <p className="winner-label">{winners.length > 1 ? "優勝（同点）" : "優勝"}</p>
        {winners.map(({ team, color }) => (
          <h1 key={team.id} className="winner-name" style={teamStyle(color)}>
            {team.name}
          </h1>
        ))}
        <p className="winner-coins">
          <strong>{winners[0]?.team.coins.toLocaleString()}</strong>枚
        </p>
      </section>
      <RankingTable />
      <section className="awards">
        <div className="award">
          <h2>最高配当ワード</h2>
          {bestHit ? (
            <p>
              <strong>{hitWord?.text ?? bestHit.wordId}</strong> ×{bestHit.odds}
              <span>{teamName(bestHit.teamId)}</span>
            </p>
          ) : (
            <p>当たりはありませんでした</p>
          )}
        </div>
        <div className="award">
          <h2>1ラウンドでいちばん増えたチーム</h2>
          {bestRound ? (
            <p>
              <strong>{teamName(bestRound.teamId)}</strong> {formatDelta(bestRound.delta)}枚
              <span>ラウンド {bestRound.round}</span>
            </p>
          ) : (
            <p>増えたチームはありませんでした</p>
          )}
        </div>
      </section>
      {celebrate && <Celebration won={winners.some(({ team }) => team.id === myTeam?.id)} />}
    </main>
  );
}

/**
 * 最終結果の演出。最終結果に進んだのを受けたときに1回だけ流す（atoms.finale）。描き直しや、司会者のシートを開け閉めしても流し直さない。
 * 王冠が落ちてきて月桂冠が開く（CSS）のに合わせて、優勝チームのメンバーには光と紙吹雪とコインの雨、ほかのメンバーには少しの紙吹雪を降らせる。
 * どこかをタップしたら早送りし、王冠と月桂冠も止まった形にする。
 */
function Celebration({ won }: { won: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    playFanfare(won);
    const winner = document.querySelector(".winner");
    if (prefersReducedMotion() || !winner) return;
    const layer = host.current!;
    // 王冠（.winner::before）の真ん中
    const rect = winner.getBoundingClientRect();
    const crown = { x: rect.left + rect.width / 2, y: rect.top + 49 };
    const effect = runEffect(
      won ? "winner" : "winner-calm",
      () => import("../client/effects/winner").then(({ winnerScene }) => winnerScene(layer, { won, crown })),
      () => {},
    );
    // 早送りでは、王冠と月桂冠の動きも終わりの形にする
    return bindEffect(effect, () => {
      for (const animation of winner.getAnimations({ subtree: true })) animation.finish();
    });
  }, [won]);
  return <div className="coin-layer" ref={host} aria-hidden />;
}
