import { useAtomValue } from "jotai/react";
import * as atoms from "../client/atoms";
import { CardGrid } from "./Board";
import { CoinRain } from "./CoinRain";
import { RankingTable } from "./RankingTable";

const TIER_TEXT = { small: "当たり！", medium: "大当たり！", large: "超大当たり！", jackpot: "大穴！！" } as const;

/** S6 ラウンド結果。的中ワード、増減、順位を上半分に出し、下の盤面で当たりのカードを順に点灯させる。 */
export function RoundResult() {
  const view = useAtomValue(atoms.snapshot)!;
  const table = useAtomValue(atoms.table)!;
  const board = useAtomValue(atoms.board);
  const win = useAtomValue(atoms.myWin);
  const answers = table.result?.answers ?? [];
  const hits = board.filter((word) => answers.includes(word.id));
  return (
    <main className="screen result">
      <header className="result-head">
        <p className="result-round">ラウンド {view.round} の結果</p>
        <h1 className="song-title">{table.song?.title}</h1>
        <p className="song-artist">{table.dataset?.artist.name}</p>
        {win && win.tier !== "none" && (
          <p className="my-win" data-tier={win.tier}>
            {TIER_TEXT[win.tier]} <strong>+{win.coins.toLocaleString()}</strong>枚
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
      <RankingTable deltas={table.result?.deltas} />
      <CardGrid answers={answers} live={false} />
      {win && <CoinRain tier={win.tier} />}
    </main>
  );
}
