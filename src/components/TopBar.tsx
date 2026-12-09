import { useAtomValue, useSetAtom } from "jotai/react";
import { useId, ViewTransition } from "react";
import type { CSSProperties, JSX } from "react";
import { Button, Dialog, DialogTrigger, Heading, Popover, Switch } from "react-aria-components";
import * as atoms from "../client/atoms";
import { isDemoStage } from "../shared/protocol";
import type { Phase, Stage } from "../shared/protocol";
import { CenteredDialog } from "./ConfirmDialog";
import { HostSheet } from "./HostSheet";
import { formatCoins, teamStyle } from "./team";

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
export function TopBar(): JSX.Element {
  const code = useAtomValue(atoms.code);
  const phase = useAtomValue(atoms.phase)!;
  const stage = useAtomValue(atoms.stage)!;
  const round = useAtomValue(atoms.round);
  const songCount = useAtomValue(atoms.songCount);
  const hostMode = useAtomValue(atoms.hostMode);
  const demo = isDemoStage(stage);
  return (
    <header className="topbar">
      <div className="topbar-row">
        <div className="room-meta">
          <span>部屋 {code}</span>
          <span>{phase === "lobby" ? "ロビー" : `ラウンド ${round}/${songCount}`}</span>
        </div>
        <div className="topbar-center">
          <StageStatus stage={stage} />
        </div>
        {hostMode && <HostSheet />}
        <Menu />
      </div>
      {/* ロビーでは本番の残高を出さない（コインは開始のときに配り直す）。ロビーのデモでは練習のコインを出す */}
      {stage !== "lobby" && <Standings demo={demo} />}
    </header>
  );
}

/** 帯の真ん中。デモ中は「練習」、締切時刻のある受付中は残り時間、ほかは局面の名前。 */
function StageStatus({ stage }: { stage: Stage }) {
  const deadline = useAtomValue(atoms.deadline);
  if (isDemoStage(stage)) return <span className="badge practice">練習</span>;
  if (stage === "betting" && typeof deadline === "number") return <Countdown />;
  return <span className="phase-label">{PHASE_LABEL[stage]}</span>;
}

/** 残り時間。読んでいるあいだだけ時計が刻み（atoms.remaining）、秒が変わったときだけ描き直す。 */
function Countdown() {
  const seconds = useAtomValue(atoms.remaining)!;
  return (
    <span className="timer" role="timer" data-urgent={seconds <= 5 || undefined} data-zero={seconds === 0 || undefined}>
      {seconds}
      <small>秒</small>
    </span>
  );
}

function Standings({ demo }: { demo: boolean }) {
  const ranking = useAtomValue(atoms.ranking);
  return (
    // 4チームまでは大きな札（3チームまでは月桂樹を添える）、もっと多ければ小さな札を並べる
    <ol
      className="standings"
      aria-label={demo ? "練習のコイン" : "順位"}
      data-plates={ranking.length <= 4 ? ranking.length : undefined}
    >
      {/* 順位が入れ替わったら、局面の切り替えにあわせて札が動く。自チームの札は名前を付け、どの画面でも同じものとして動かす */}
      {ranking.map(({ team, rank, color, mine }) => (
        <ViewTransition key={team.id} name={mine ? "my-badge" : undefined}>
          <li className="standing" style={teamStyle(color)} data-mine={mine || undefined}>
            <span className="standing-rank">{rank}</span>
            <span className="standing-name">{team.name}</span>
            {/* data-coins は結果発表の演出が数え上げる先の額。演出は数字を直接書き換え、終わりにこの額に戻す。
                --len（文字数）で、大きな札の幅に収まるよう文字を縮める */}
            <span
              className="standing-coins"
              data-coins={team.coins}
              style={{ "--len": formatCoins(team.coins).length } as CSSProperties}
            >
              {formatCoins(team.coins)}
            </span>
            <small className="standing-unit">枚</small>
          </li>
        </ViewTransition>
      ))}
    </ol>
  );
}

function Menu() {
  const hostMode = useAtomValue(atoms.hostMode);
  // スイッチは押したらすぐ動かす（返事を待つあいだは送った値。断られたら戻る）
  const hostSwitch = useAtomValue(atoms.hostSwitch);
  const setHostMode = useSetAtom(atoms.setHostMode);
  const host = useAtomValue(atoms.host);
  const me = useAtomValue(atoms.me);
  const myTeam = useAtomValue(atoms.myTeam);
  const live = useAtomValue(atoms.live);
  return (
    <>
      <DialogTrigger>
        <Button className="menu-button" aria-label="メニュー">
          <span className="burger" aria-hidden />
        </Button>
        <Popover className="menu" placement="bottom end">
          <Dialog className="menu-dialog" aria-label="メニュー">
            {me && (
              <p className="menu-me">
                {me.nickname}（{myTeam?.name ?? "チームなし"}）
              </p>
            )}
            {/* つながっていないあいだは切り替えない。無効にするとフォーカスが外れるので、読むだけにする */}
            <Switch className="switch" isSelected={hostSwitch} isReadOnly={!live} onChange={setHostMode}>
              <span className="switch-track" aria-hidden>
                <span className="switch-thumb" />
              </span>
              司会者モード
            </Switch>
            <p className="menu-note">
              オンにすると、ゲームを進める操作が「司会」ボタンから出せます。賭けはそのまま続けられます。司会者はルームに1人だけです。
            </p>
            {host && !hostMode && !hostSwitch && <p className="menu-note">いまの司会者: {host.nickname}</p>}
          </Dialog>
        </Popover>
      </DialogTrigger>
      <TakeOverDialog />
    </>
  );
}

/** ほかの人が司会者モードのときにオンにしようとしたら、代わるかを確かめる。 */
function TakeOverDialog() {
  const busy = useAtomValue(atoms.hostBusy);
  const host = useAtomValue(atoms.host);
  const takeOver = useSetAtom(atoms.takeOverHost);
  const cancel = useSetAtom(atoms.cancelTakeOver);
  // つながっていないあいだは送れない（ためずに捨てる）ので、確認ダイアログと同じく押しても送らない
  const live = useAtomValue(atoms.live);
  const description = useId();
  const name = host?.nickname ?? "ほかの人";
  return (
    <CenteredDialog
      role="alertdialog"
      aria-describedby={description}
      isOpen={busy}
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
    >
      <Heading slot="title">司会者を代わりますか？</Heading>
      <p id={description}>
        いまは{name}さんが司会者モードです。代わると、{name}さんの司会者モードはオフになります。
      </p>
      <div className="confirm-buttons">
        {/* 開いたダイアログの「やめる」へフォーカスを移す（ダイアログを開いたのは本人の操作。押し間違いで代わらない） */}
        {/* oxlint-disable-next-line jsx-a11y/no-autofocus */}
        <Button className="button plain" autoFocus onPress={() => cancel()}>
          やめる
        </Button>
        {/* 無効にするとフォーカスが外れるので、つながっていないことは aria-disabled で知らせ、押しても送らない */}
        <Button
          className="button primary"
          aria-disabled={!live || undefined}
          onPress={() => {
            if (live) takeOver();
          }}
        >
          代わる
        </Button>
      </div>
    </CenteredDialog>
  );
}
