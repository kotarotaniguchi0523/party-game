import { useAtom, useAtomValue } from "jotai/react";
import { useEffect, useEffectEvent, useRef } from "react";
import type { JSX } from "react";
import * as atoms from "../client/atoms";
import { centerOf } from "../client/dom";
import { HOARD_MAX } from "../client/coin-layout";
import { bindEffect, runEffect } from "../client/effects/runner";
import { playFanfare } from "../client/effects/sound";
import { length } from "../client/tokens";
import { CoinHoard } from "./CoinHoard";
import { CoinSpill } from "./CoinSpill";
import { useReducedMotion } from "../client/hooks";
import { Sparkles, StageDressing } from "./Dressing";
import { RankingTable } from "./RankingTable";
import { formatCoins, formatDelta, teamStyle } from "./team";

const loadWinner = async () => import("../client/effects/winner");

/**
 * S7 最終結果。優勝チームを大きく出し、順位と最終コイン、最高配当ワード、1ラウンドでいちばん増えたチームを添える。
 * 最終結果に進んだのを受けたときは、紙吹雪が終わってから、下の受け皿に金貨を払い出して積み上げる（順位が上ほど多い）。
 */
export function FinalResult(): JSX.Element {
  const phase = useAtomValue(atoms.phase);
  const winners = useAtomValue(atoms.winners);
  const myStanding = useAtomValue(atoms.myStanding);
  const celebrate = useAtomValue(atoms.finale);
  // 金貨の山は自チームの順位で大きさを決める（1位がいちばん高い）。チームのない人には優勝チームの山を見せる
  const mine = myStanding ?? winners[0];
  const level = mine ? Math.max(1, HOARD_MAX + 1 - mine.rank) : 1;
  // 紙吹雪が終わったら払い出す
  const [celebrated, setCelebrated] = useAtom(atoms.finaleSettled);
  return (
    <>
      <main className="screen final">
        <StageDressing />
        {phase === "closed" && <p className="closed-note">このルームは閉じました。結果だけ見られます。</p>}
        <CoinHoard seed="final" level={level} team={mine?.color}>
          <Winner celebrate={celebrate} />
        </CoinHoard>
        <RankingTable />
        <Awards />
      </main>
      <CoinSpill seed="final-spill" level={level} pour={celebrate} started={celebrated} />
      {/* 演出の層は上の帯よりも上に出す（.final は isolation で重なりを閉じるので、その外に置く）。結果発表のコインの雨と同じ */}
      {celebrate && <Celebration won={myStanding?.rank === 1} onSettled={() => setCelebrated(true)} />}
    </>
  );
}

/** 優勝チーム。王冠の下に金の「優勝」、その下にチームの名前と最終コインを書いた札。同点なら名前を並べる。 */
function Winner({ celebrate }: { celebrate: boolean }) {
  const winners = useAtomValue(atoms.winners);
  return (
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
  );
}

/**
 * 最高配当ワードと、1ラウンドでいちばん増えたチーム。最高配当が同点なら、当てたチームをみな「、」でつないで出し、
 * 同じオッズの別のワードは行を分ける。
 */
function Awards(): JSX.Element {
  const bestHits = useAtomValue(atoms.bestHits);
  const teams = useAtomValue(atoms.roomTeams)!;
  const bestRound = useAtomValue(atoms.final)?.bestRound;
  const teamName = (id: string) => teams.find((team) => team.id === id)?.name ?? "";
  return (
    <section className="awards">
      <div className="award">
        <h2>最高配当ワード</h2>
        {bestHits.length > 0 ? (
          bestHits.map((hit) => (
            <p key={hit.wordId}>
              <strong>{hit.text}</strong>
              <em>×{hit.odds}</em>
              <span>{hit.teams.join("、")}</span>
            </p>
          ))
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
 * 演出が終わったら（早送り、画面を隠した、描けない、優勝の札がない、動きを減らす設定で流さないときも）`onSettled` を呼ぶ
 * （開発の StrictMode では2回呼ぶことがある）。
 * 画面を離れて片付けたときは呼ばない。
 */
function Celebration({ won, onSettled }: { won: boolean; onSettled: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const settled = useEffectEvent(onSettled);
  // 始めるときの設定で決める（流している途中で設定を変えても、流し直さない）
  const reducedMotion = useReducedMotion();
  const still = useEffectEvent(() => reducedMotion);
  useEffect(() => {
    // 音は片付けで止める（開発の StrictMode で effect を2回流しても、2回は鳴らさない）
    const stopFanfare = playFanfare(won);
    const winner = document.querySelector(".winner");
    if (still() || !winner) {
      settled();
      return stopFanfare;
    }
    const layer = host.current!;
    // 王冠（.winner::before、札のいちばん上）の真ん中
    const crown = { x: centerOf(winner).x, y: winner.getBoundingClientRect().top + length("--crown-h") / 2 };
    // 片付け（画面を離れた、開発の StrictMode の流し直し）で終わったときは、終わったと知らせない
    let leaving = false;
    const effect = runEffect(
      won ? "winner" : "winner-calm",
      async () => loadWinner().then(async ({ winnerScene }) => winnerScene(layer, { won, crown })),
      // 最終結果の画面は演出の前から終わりの形なので、見せ直すものはなく、終わったと知らせるだけ
      () => {
        if (!leaving) settled();
      },
    );
    // 早送りでは、王冠と月桂冠の動きも終わりの形にする（ずっと続く光の粒のまたたきはそのまま）
    const unbind = bindEffect(effect, () => {
      for (const animation of winner.getAnimations({ subtree: true })) {
        if (animation.effect?.getComputedTiming().endTime !== Infinity) animation.finish();
      }
    });
    return () => {
      leaving = true;
      unbind();
      stopFanfare();
    };
  }, [won]);
  return <div className="coin-layer" ref={host} aria-hidden />;
}
