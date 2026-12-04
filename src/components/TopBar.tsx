import { useAtom, useAtomValue } from "jotai/react";
import { Button, Dialog, DialogTrigger, Popover, Switch } from "react-aria-components";
import * as atoms from "../client/atoms";
import type { Phase } from "../shared/protocol";
import { useRemaining } from "./clock";
import { HostSheet } from "./HostSheet";
import { teamStyle } from "./team";

const PHASE_LABEL: Record<Phase, string> = {
  lobby: "ロビー",
  waiting: "曲を待っています",
  titleShown: "まもなくBETスタート",
  betting: "BET受付中",
  locked: "BET受付終了",
  revealed: "結果発表",
  finished: "最終結果",
  closed: "最終結果",
};

/**
 * どの画面でも上に出す帯。部屋番号、ラウンド、残り時間、全チームの残高と順位、メニュー。
 * 賭けが届いても変わらない項目だけを読み、残高の列（Standings）だけが描き直される。
 */
export function TopBar() {
  const code = useAtomValue(atoms.code);
  const phase = useAtomValue(atoms.phase)!;
  const round = useAtomValue(atoms.round)!;
  const { songCount } = useAtomValue(atoms.settings)!;
  const deadline = useAtomValue(atoms.deadline);
  const demo = useAtomValue(atoms.demoPhase) !== null;
  const hostMode = useAtomValue(atoms.hostMode);
  // 曲を待っているあいだは、次の曲が何曲目かを出す
  const shownRound = phase === "waiting" ? Math.min(round + 1, songCount) : round;
  return (
    <header className="topbar">
      <div className="topbar-row">
        <div className="room-meta">
          <span>部屋 {code}</span>
          <span>{phase === "lobby" ? "ロビー" : `ラウンド ${shownRound}/${songCount}`}</span>
        </div>
        <div className="topbar-center">
          {demo ? (
            <span className="badge practice">練習</span>
          ) : phase === "betting" && deadline ? (
            <Countdown deadline={deadline} />
          ) : (
            <span className="phase-label">{PHASE_LABEL[phase]}</span>
          )}
        </div>
        {hostMode && <HostSheet />}
        <Menu />
      </div>
      {/* ロビーでは前のゲームの残高が残っているので出さない（コインは開始のときに配り直す） */}
      {(demo || phase !== "lobby") && <Standings demo={demo} />}
    </header>
  );
}

function Countdown({ deadline }: { deadline: number }) {
  const seconds = useRemaining(deadline);
  return (
    <span className="timer" role="timer" data-urgent={seconds <= 5 || undefined} data-zero={seconds === 0 || undefined}>
      {seconds}
      <small>秒</small>
    </span>
  );
}

function Standings({ demo }: { demo: boolean }) {
  const ranking = useAtomValue(atoms.ranking);
  const teamIds = useAtomValue(atoms.teamIds);
  const myTeam = useAtomValue(atoms.myTeam);
  return (
    <ol className="standings" aria-label={demo ? "練習のコイン" : "順位"}>
      {ranking.map(({ team, rank }) => (
        <li
          key={team.id}
          className="standing"
          style={teamStyle(teamIds.indexOf(team.id))}
          data-mine={team.id === myTeam?.id || undefined}
        >
          <span className="standing-rank">{rank}</span>
          <span className="standing-name">{team.name}</span>
          <span className="standing-coins">{team.coins.toLocaleString()}</span>
        </li>
      ))}
    </ol>
  );
}

function Menu() {
  const [hostMode, setHostMode] = useAtom(atoms.hostMode);
  const me = useAtomValue(atoms.me);
  const myTeam = useAtomValue(atoms.myTeam);
  return (
    <DialogTrigger>
      <Button className="menu-button" aria-label="メニュー">
        <span className="burger" aria-hidden />
      </Button>
      <Popover className="menu" placement="bottom end">
        <Dialog className="menu-dialog" aria-label="メニュー">
          {me && (
            <p className="menu-me">
              {me.nickname}（{myTeam?.name}）
            </p>
          )}
          <Switch className="switch" isSelected={hostMode} onChange={setHostMode}>
            <span className="switch-track" aria-hidden>
              <span className="switch-thumb" />
            </span>
            司会者モード
          </Switch>
          <p className="menu-note">
            オンにすると、ゲームを進める操作が「司会」ボタンから出せます。賭けはそのまま続けられます。
          </p>
        </Dialog>
      </Popover>
    </DialogTrigger>
  );
}
