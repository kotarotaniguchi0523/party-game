import { useAtomValue } from "jotai/react";
import { useState, ViewTransition } from "react";
import type { CSSProperties, JSX } from "react";
import * as atoms from "../client/atoms";
import { CardGrid } from "./Board";
import { CoinHoard } from "./CoinHoard";
import { CoinRain } from "./CoinRain";
import { CoinSpill } from "./CoinSpill";
import { Sparkles } from "./Dressing";
import { CountUp } from "./RankingTable";
import { formatCoins, formatDelta, teamStyle } from "./team";

const TIER_TEXT = { small: "当たり！", medium: "大当たり！", large: "超大当たり！", jackpot: "大穴！！" } as const;
/** 金貨の山の大きさ。自チームの当たりが大きいほど、柱が高い。 */
const HOARD = { none: 1, small: 2, medium: 3, large: 4, jackpot: 5 } as const;

/**
 * S6 ラウンド結果。的中ワード、増減、順位を上半分に出し、下の盤面で当たりのカードを順に点灯させる。
 * 自チームが当たったら、コインの雨が終わってから、下の受け皿に金貨を払い出して積み上げる。
 */
export function RoundResult(): JSX.Element {
  const round = useAtomValue(atoms.round);
  const table = useAtomValue(atoms.table);
  const result = useAtomValue(atoms.result);
  const hits = useAtomValue(atoms.hitWords);
  const win = useAtomValue(atoms.myWin);
  const fanfare = useAtomValue(atoms.fanfare);
  const myColor = useAtomValue(atoms.myColor);
  const level = HOARD[win?.tier ?? "none"];
  // コインの雨が終わったら払い出す。結果の画面のまま次の曲の開示を受けたら（つなぎ直したとき）、その曲の雨をまた待つので、
  // 雨が終わった曲を覚え、雨と受け皿は曲ごとに作り直す
  const [rained, setRained] = useState<number | null>(null);
  return (
    <>
      <main className="screen result">
        <header className="result-head">
          <Sparkles />
          <p className="result-round">ラウンド {round} の結果</p>
          <ViewTransition name="song-title">
            <h1 className="song-title">{table.song?.title}</h1>
          </ViewTransition>
          <p className="song-artist">{table.dataset?.artist.name}</p>
          {win && win.tier !== "none" && (
            <p className="my-win" data-tier={win.tier}>
              {TIER_TEXT[win.tier]} <strong>{formatDelta(win.coins)}</strong>枚
            </p>
          )}
        </header>
        <CoinHoard className="result-hoard" seed={`round-${round}`} level={level} team={myColor}>
          <h2 className="ribbon">的中ワード</h2>
          <ul className="answers" aria-label="正解ワード">
            {hits.map((word, index) => (
              <li key={word.id} style={{ animationDelay: `${index * 0.4}s` }}>
                <span className="answer-word">{word.text}</span>
                <span className="answer-odds">×{word.odds}</span>
              </li>
            ))}
          </ul>
        </CoinHoard>
        <ResultPlates deltas={result?.deltas ?? {}} />
        <CardGrid live={false} />
        {win && fanfare && <CoinRain key={round} tier={win.tier} paid={win.paid} onSettled={() => setRained(round)} />}
      </main>
      <CoinSpill
        key={round}
        seed={`round-${round}-spill`}
        level={level}
        pour={Boolean(win && fanfare && win.tier !== "none")}
        started={rained === round}
      />
    </>
  );
}

/** 札の数から決める1行の札の数。3つまでは1行、4つは2つずつ、6つまでは3つずつ、それより多ければ4つずつ。 */
function perRowOf(plates: number): number {
  if (plates <= 3) return plates;
  if (plates === 4) return 2;
  return plates <= 6 ? 3 : 4;
}

/**
 * チームごとの結果の札。順位の順に、この曲の増減を大きく、いまの残高をその下に出す（残高は開示の前の額から数え上げる）。
 * 札の数で1行の数を決め（2〜4）、上限の5チームでも2行に収める。自チームの札は金の縁で目立たせる。
 */
function ResultPlates({ deltas }: { deltas: Record<string, number> }) {
  const ranking = useAtomValue(atoms.ranking);
  const perRow = perRowOf(ranking.length);
  return (
    <ol
      className="plates"
      aria-label="順位"
      data-dense={perRow === 4 || undefined}
      style={{ "--per-row": perRow } as CSSProperties}
    >
      {ranking.map(({ team, rank, color, mine }) => {
        const delta = deltas[team.id] ?? 0;
        return (
          <li key={team.id} className="plate" style={teamStyle(color)} data-rank={rank} data-mine={mine || undefined}>
            <span className="plate-rank">{rank}位</span>
            <span className="plate-name">{team.name}</span>
            {/* --len（文字数）で、札の幅に収まるよう文字を縮める */}
            <span
              className="plate-delta"
              data-sign={Math.sign(delta)}
              style={{ "--len": formatDelta(delta).length } as CSSProperties}
            >
              {formatDelta(delta)}
              <small>枚</small>
            </span>
            <span className="plate-coins" style={{ "--len": formatCoins(team.coins).length } as CSSProperties}>
              <CountUp from={team.coins - delta} to={team.coins} />
              <small>枚</small>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
