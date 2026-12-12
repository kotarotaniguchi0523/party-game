import { useAtomValue } from "jotai/react";
import { ViewTransition } from "react";
import type { CSSProperties, JSX } from "react";
import * as atoms from "../client/atoms";
import type { Stage } from "../shared/protocol";
import { GLOW_MS } from "../shared/rules";
import { ChipTray } from "./ChipTray";
import { MemberButtons } from "./Lobby";
import { CoinRain } from "./CoinRain";
import { Hoard } from "./Dressing";
import { FOOT_HOARD } from "./hoards";
import { RankingTable } from "./RankingTable";
import { SingControls } from "./SingControls";
import { WordCard } from "./WordCard";

/** 歌唱中の光り方の長さ（styles の .card-glow）。 */
const GLOW_STYLE = { "--dur-glow": `${GLOW_MS}ms` } as CSSProperties;

/** 見出しの下に添える一言。 */
const NOTE: Partial<Record<Stage, string>> = {
  titleShown: "BETスタートまでお待ちください",
  practicing: "練習モード（時間制限なし）：チップを置いて試せます",
  practiceRevealed: "練習の結果です（本番のスコアには影響しません）",
};

/**
 * S4 盤面。曲を待つ、盤面を出した、BET受付中、BET受付終了、デモで見た目だけが変わる。
 * 見るものは上、押すもの（チップ）は下に置く。
 */
export function Board(): JSX.Element {
  const stage = useAtomValue(atoms.stage)!;
  // ロビーから開いたデモのあいだも、チームとニックネームは変えられる
  const phase = useAtomValue(atoms.phase);
  const table = useAtomValue(atoms.table);
  const result = useAtomValue(atoms.result);
  const canBet = useAtomValue(atoms.canBet);
  const timeUp = useAtomValue(atoms.timeUp);
  const singing = useAtomValue(atoms.singing);

  if (stage === "waiting") return <Waiting artist={table.dataset?.artist.name} />;

  // 0秒になったら、サーバーが締める（猶予のあと）のを待たずに受付終了を見せる。歌唱中は暗くしない
  const locked = (stage === "locked" && !singing) || (stage === "betting" && timeUp);
  const live = canBet && !timeUp;
  return (
    <>
      <main className="screen board" data-locked={locked || undefined} data-demo={table.demo || undefined}>
        <SongHeading note={singing ? "歌唱中" : NOTE[stage]} />
        {phase === "lobby" && (
          <div className="member-row">
            <MemberButtons />
          </div>
        )}
        {stage === "practiceRevealed" && result && <DemoResult deltas={result.deltas} />}
        {/* 足もとの飾りはカードより先に描き、カードの後ろに敷く */}
        <BoardFoot />
        <CardGrid live={live} />
        {locked && <ClosedBanner />}
      </main>
      <BoardTray />
    </>
  );
}

function BoardTray() {
  const canUndo = useAtomValue(atoms.canUndo);
  const timeUp = useAtomValue(atoms.timeUp);
  const singing = useAtomValue(atoms.singing);
  const hostMode = useAtomValue(atoms.hostMode);
  const teamless = useAtomValue(atoms.teamless);
  const undoableDemo = useAtomValue(atoms.lastChip);
  if (hostMode && teamless && !singing && !undoableDemo) return null;
  return singing && hostMode ? <SingControls /> : <ChipTray undoable={canUndo && !timeUp} />;
}

function SongHeading({ note }: { note: string | undefined }) {
  const { demo } = useAtomValue(atoms.table);
  const { title, sub } = useAtomValue(atoms.heading);
  return (
    <header className="song">
      <ViewTransition name="song-title">
        <h1 className="song-title">{title}</h1>
      </ViewTransition>
      {!demo && <p className="song-artist">{sub}</p>}
      {note && <p className="song-note">{note}</p>}
    </header>
  );
}

function ClosedBanner() {
  const { title, sub, hidden } = useAtomValue(atoms.heading);
  return (
    <div className="closed-banner" role="status">
      <strong>BET受付終了</strong>
      <span>{title}</span>
      {!hidden && <span>{sub}</span>}
    </div>
  );
}

export function CardGrid({ live }: { live: boolean }): JSX.Element {
  const board = useAtomValue(atoms.board);
  // 受付中、受付終了、結果で同じ盤面を見せる。画面が変わっても盤面は名前でつなぎ、入れ替えずに位置を移す
  return (
    <ViewTransition name="board">
      <div className="grid" style={GLOW_STYLE}>
        {board.map((word) => (
          <WordCard key={word.id} word={word} live={live} />
        ))}
      </div>
    </ViewTransition>
  );
}

/** 盤面の足もとの飾り。下の帯の後ろから、金貨の柱と自チームの色のチップの山が顔を出す。賭けでは描き直さない。 */
function BoardFoot() {
  const team = useAtomValue(atoms.myColor);
  return <Hoard sides={[FOOT_HOARD, FOOT_HOARD]} height={1.6} className="board-foot" team={team} />;
}

function DemoResult({ deltas }: { deltas: Record<string, number> }) {
  const win = useAtomValue(atoms.myWin);
  return (
    <section className="demo-result">
      <RankingTable deltas={deltas} />
      {win && <CoinRain tier={win.tier} paid={win.paid} />}
    </section>
  );
}

function Waiting({ artist }: { artist?: string }) {
  return (
    <main className="screen">
      <div className="waiting-head">
        <p className="waiting-title">次の曲を待っています</p>
        <p className="waiting-artist">{artist ? `現在の歌手: ${artist}` : "司会者が曲を選んでいます"}</p>
      </div>
      <RankingTable />
    </main>
  );
}
