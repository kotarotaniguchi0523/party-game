import { useAtomValue } from "jotai/react";
import { ViewTransition } from "react";
import type { JSX } from "react";
import * as atoms from "../client/atoms";
import type { Stage } from "../shared/protocol";
import { ChipTray } from "./ChipTray";
import { MemberButtons } from "./Lobby";
import { useTimeUp } from "./clock";
import { CoinRain } from "./CoinRain";
import { Hoard } from "./Dressing";
import { FOOT_HOARD } from "./hoards";
import { RankingTable } from "./RankingTable";
import { WordCard } from "./WordCard";

/** 見出しの下に添える一言。 */
const NOTE: Partial<Record<Stage, string>> = {
  titleShown: "BETスタートまでチップは置けません",
  practicing: "時間制限なし。チップを置いてみましょう",
  practiceRevealed: "練習の答えです。点数には数えません",
};

/**
 * S4 盤面。曲を待つ、曲名を表示、BET受付中、BET受付終了、デモで見た目だけが変わる。
 * 見るものは上、押すもの（チップ）は下に置く。
 */
export function Board(): JSX.Element {
  const stage = useAtomValue(atoms.stage)!;
  // ロビーから開いたデモのあいだも、チームとニックネームは変えられる
  const phase = useAtomValue(atoms.phase);
  const table = useAtomValue(atoms.table);
  // デモを開けるのは締切時刻のない局面（ロビー、待機、開示のあと）だけなので、デモ中は null
  const deadline = useAtomValue(atoms.deadline) ?? null;
  const result = useAtomValue(atoms.result);
  const canBet = useAtomValue(atoms.canBet);
  const timeUp = useTimeUp(deadline);

  if (stage === "waiting") return <Waiting artist={table.dataset?.artist.name} />;

  // 0秒になったら、サーバーが締める（猶予のあと）のを待たずに受付終了を見せる
  const locked = stage === "locked" || (stage === "betting" && timeUp);
  const live = canBet && !timeUp;
  return (
    <>
      <main className="screen board" data-locked={locked || undefined} data-demo={table.demo || undefined}>
        <SongHeading demo={table.demo} title={table.song?.title} artist={table.dataset?.artist.name}>
          {NOTE[stage]}
        </SongHeading>
        {phase === "lobby" && (
          <div className="member-row">
            <MemberButtons />
          </div>
        )}
        {stage === "practiceRevealed" && result && <DemoResult deltas={result.deltas} />}
        {/* 足もとの飾りはカードより先に描き、カードの後ろに敷く */}
        <BoardFoot />
        <CardGrid answers={result?.answers} live={live} />
        {locked && (
          <div className="closed-banner" role="status">
            <strong>BET受付終了</strong>
            <span>{table.song?.title}</span>
            <span>{table.dataset?.artist.name}</span>
          </div>
        )}
      </main>
      <ChipTray live={live} />
    </>
  );
}

function SongHeading({
  demo,
  title,
  artist,
  children,
}: {
  demo: boolean;
  title?: string;
  artist?: string;
  children: string | undefined;
}) {
  return (
    <header className="song">
      <ViewTransition name="song-title">
        <h1 className="song-title">{title}</h1>
      </ViewTransition>
      {!demo && <p className="song-artist">{artist}</p>}
      {children && <p className="song-note">{children}</p>}
    </header>
  );
}

export function CardGrid({ answers, live }: { answers?: string[]; live: boolean }): JSX.Element {
  const board = useAtomValue(atoms.board);
  // 自チーム（チップが飛んでいく先の山）は、カードごとに読まずにここで1回だけ読んで渡す
  const myTeamId = useAtomValue(atoms.me)?.teamId;
  // 正解ワードが何番目に開くか。カードごとに配列を探さずに引く
  const answerOrder = new Map<string, number>(answers?.map((id, index) => [id, index]));
  // 受付中、受付終了、結果で同じ盤面を見せる。画面が変わっても盤面は名前でつなぎ、入れ替えずに位置を移す
  return (
    <ViewTransition name="board">
      <div className="grid">
        {board.map((word) => (
          <WordCard
            key={word.id}
            word={word}
            myTeamId={myTeamId}
            live={live}
            hit={answers && answerOrder.has(word.id)}
            order={answers && (answerOrder.get(word.id) ?? -1)}
          />
        ))}
      </div>
    </ViewTransition>
  );
}

/** 盤面の足もとの飾り。下の帯の後ろから、金貨の柱と自チームの色のチップの山が顔を出す。賭けでは描き直さない。 */
function BoardFoot() {
  const me = useAtomValue(atoms.me);
  const teamIds = useAtomValue(atoms.teamIds);
  const team = me ? teamIds.indexOf(me.teamId) : -1;
  return (
    <Hoard sides={[FOOT_HOARD, FOOT_HOARD]} height={1.6} className="board-foot" team={team < 0 ? undefined : team} />
  );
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
        <p className="waiting-title">曲を待っています</p>
        <p className="waiting-artist">{artist ? `いまの歌手: ${artist}` : "司会者が歌手と曲を選びます"}</p>
      </div>
      <RankingTable />
    </main>
  );
}
