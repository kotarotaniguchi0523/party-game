import { useAtomValue } from "jotai/react";
import * as atoms from "../client/atoms";
import { RankingTable } from "./RankingTable";
import { formatDelta, teamStyle } from "./team";

/** S7 最終結果。優勝チームを大きく出し、順位と最終コイン、最高配当ワード、1ラウンドでいちばん増えたチームを添える。 */
export function FinalResult() {
  const view = useAtomValue(atoms.snapshot)!;
  const ranking = useAtomValue(atoms.ranking);
  const teamIds = useAtomValue(atoms.teamIds);
  const { datasets } = useAtomValue(atoms.data);
  const winners = ranking.filter(({ rank }) => rank === 1).map(({ team }) => team);
  const teamName = (id: string) => view.teams.find((team) => team.id === id)?.name ?? "";
  const bestHit = view.final?.bestHit;
  const bestRound = view.final?.bestRound;
  const hitWord = bestHit
    ? datasets.find((dataset) => dataset.artist.id === bestHit.artistId)?.words.find((w) => w.id === bestHit.wordId)
    : undefined;
  return (
    <main className="screen final">
      {view.phase === "closed" && <p className="closed-note">このルームは閉じました。結果だけ見られます。</p>}
      <section className="winner">
        <p className="winner-label">{winners.length > 1 ? "優勝（同点）" : "優勝"}</p>
        {winners.map((team) => (
          <h1 key={team.id} className="winner-name" style={teamStyle(teamIds.indexOf(team.id))}>
            {team.name}
          </h1>
        ))}
        <p className="winner-coins">
          <strong>{winners[0]?.coins.toLocaleString()}</strong>枚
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
    </main>
  );
}
