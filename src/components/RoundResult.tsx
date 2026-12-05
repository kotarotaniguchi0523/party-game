import { useAtomValue } from "jotai/react";
import { ViewTransition } from "react";
import * as atoms from "../client/atoms";
import { CardGrid } from "./Board";
import { CoinRain } from "./CoinRain";
import { RankingTable } from "./RankingTable";
import { formatDelta } from "./team";

const TIER_TEXT = { small: "当たり！", medium: "大当たり！", large: "超大当たり！", jackpot: "大穴！！" } as const;

/** S6 ラウンド結果。的中ワード、増減、順位を上半分に出し、下の盤面で当たりのカードを順に点灯させる。 */
export function RoundResult() {
  const round = useAtomValue(atoms.round);
  const table = useAtomValue(atoms.table);
  const result = useAtomValue(atoms.result);
  const board = useAtomValue(atoms.board);
  const win = useAtomValue(atoms.myWin);
  const fanfare = useAtomValue(atoms.fanfare);
  const answers = result?.answers ?? [];
  const hits = board.filter((word) => answers.includes(word.id));
  return (
    <main className="screen result">
      <header className="result-head">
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
      <ul className="answers" aria-label="正解ワード">
        {hits.map((word, index) => (
          <li key={word.id} style={{ animationDelay: `${index * 0.4}s` }}>
            {word.text}
            <span>×{word.odds}</span>
          </li>
        ))}
      </ul>
      <RankingTable deltas={result?.deltas} />
      <CardGrid answers={answers} live={false} />
      {win && fanfare && <CoinRain tier={win.tier} paid={win.paid} />}
    </main>
  );
}
