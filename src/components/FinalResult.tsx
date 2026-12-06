import { useAtomValue } from "jotai/react";
import { useEffect, useRef } from "react";
import type { JSX } from "react";
import * as atoms from "../client/atoms";
import { centerOf, prefersReducedMotion } from "../client/dom";
import { HOARD_MAX } from "../client/coin-layout";
import { bindEffect, runEffect } from "../client/effects/runner";
import { playFanfare } from "../client/effects/sound";
import { length } from "../client/tokens";
import { datasetOf } from "../shared/dataset";
import type { RoomView } from "../shared/protocol";
import { CoinHoard } from "./CoinHoard";
import { Sparkles, StageDressing } from "./Dressing";
import { RankingTable } from "./RankingTable";
import { formatCoins, formatDelta, teamStyle } from "./team";

/** S7 最終結果。優勝チームを大きく出し、順位と最終コイン、最高配当ワード、1ラウンドでいちばん増えたチームを添える。 */
export function FinalResult(): JSX.Element {
  const view = useAtomValue(atoms.snapshot)!;
  const ranking = useAtomValue(atoms.ranking);
  const myTeam = useAtomValue(atoms.myTeam);
  const celebrate = useAtomValue(atoms.finale);
  const winners = ranking.filter(({ rank }) => rank === 1);
  // 金貨の山は自チームの順位で大きさを決める（1位がいちばん高い）。チームのない人には優勝チームの山を見せる
  const mine = ranking.find(({ team }) => team.id === myTeam?.id) ?? winners[0];
  const level = mine ? Math.max(1, HOARD_MAX + 1 - mine.rank) : 1;
  return (
    <main className="screen final">
      <StageDressing />
      {view.phase === "closed" && <p className="closed-note">このルームは閉じました。結果だけ見られます。</p>}
      <CoinHoard seed="final" level={level} team={mine?.color}>
        <section className="winner" data-celebrate={celebrate || undefined}>
          <Sparkles />
          <p className="winner-label gold-text">優勝{winners.length > 1 && <small>（同点）</small>}</p>
          {/* チームの色の楕円の札を月桂冠で囲み、後ろに赤いリボンを渡す */}
          <div className="winner-plaque" style={teamStyle(winners[0]?.color ?? 0)}>
            {winners.map(({ team }) => (
              <h1 key={team.id} className="winner-name">
                {team.name}
              </h1>
            ))}
            <p className="winner-coins">
              <small>最終コイン</small>
              <span>
                <strong>{formatCoins(winners[0]?.team.coins ?? 0)}</strong>枚
              </span>
            </p>
          </div>
        </section>
      </CoinHoard>
      <RankingTable />
      <Awards view={view} />
      <CoinHoard seed="final-floor" level={level} team={mine?.color} />
      {celebrate && <Celebration won={winners.some(({ team }) => team.id === myTeam?.id)} />}
    </main>
  );
}

/** 最高配当ワードと、1ラウンドでいちばん増えたチーム。 */
function Awards({ view }: { view: RoomView }): JSX.Element {
  const datasets = useAtomValue(atoms.data);
  const teamName = (id: string) => view.teams.find((team) => team.id === id)?.name ?? "";
  const bestHit = view.final?.bestHit;
  const bestRound = view.final?.bestRound;
  const hitWord = bestHit && datasetOf(datasets, bestHit.artistId)?.words.find((w) => w.id === bestHit.wordId);
  return (
    <section className="awards">
      <div className="award">
        <h2>最高配当ワード</h2>
        {bestHit ? (
          <p>
            <strong>{hitWord?.text ?? bestHit.wordId}</strong>
            <em>×{bestHit.odds}</em>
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
            <strong>{teamName(bestRound.teamId)}</strong>
            <em>{formatDelta(bestRound.delta)}枚</em>
            <span>ラウンド {bestRound.round}</span>
          </p>
        ) : (
          <p>増えたチームはありませんでした</p>
        )}
      </div>
    </section>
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
    // 王冠（.winner::before、札のいちばん上）の真ん中
    const crown = { x: centerOf(winner).x, y: winner.getBoundingClientRect().top + length("--crown-h") / 2 };
    const effect = runEffect(
      won ? "winner" : "winner-calm",
      async () =>
        import("../client/effects/winner").then(async ({ winnerScene }) => winnerScene(layer, { won, crown })),
      () => {
        // 最終結果の画面は演出の前から終わりの形なので、見せ直すものがない
      },
    );
    // 早送りでは、王冠と月桂冠の動きも終わりの形にする（ずっと続く光の粒のまたたきはそのまま）
    return bindEffect(effect, () => {
      for (const animation of winner.getAnimations({ subtree: true })) {
        if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
      }
    });
  }, [won]);
  return <div className="coin-layer" ref={host} aria-hidden />;
}
