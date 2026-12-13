import { useAtom, useAtomValue, useSetAtom } from "jotai/react";
import type { JSX, ReactNode } from "react";
import {
  Button,
  Dialog,
  DialogTrigger,
  Heading,
  Label,
  Modal,
  ModalOverlay,
  Radio,
  RadioGroup,
} from "react-aria-components";
import * as atoms from "../client/atoms";
import type { AdminAction, Stage } from "../shared/protocol";
import { MAX_TEAMS, MIN_TEAMS } from "../shared/rules";
import { SettingsFields } from "./SettingsFields";
import { useOfflineReason } from "../client/hooks";
import { OfflineReason, SoftButton } from "./SoftButton";

/**
 * S5 司会者モード。盤面とは色を変えた、下から出るシート。チップの列と離して上の帯のボタンから開く。
 * いまの局面で使える操作だけを出す。
 */
export function HostSheet(): JSX.Element {
  // みんなが盤面や結果を見る局面（受付中、結果、デモ）に進んだら閉じる（atoms.hostSheetOpen）
  const [open, setOpen] = useAtom(atoms.hostSheetOpen);
  return (
    <DialogTrigger isOpen={open} onOpenChange={setOpen}>
      <Button className="host-open">司会</Button>
      <ModalOverlay className="sheet-overlay" isDismissable>
        <Modal className="sheet">
          <Dialog className="sheet-dialog" aria-label="司会者モード">
            <div className="sheet-head">
              <Heading slot="title">司会者モード</Heading>
              <Button slot="close" className="button ghost small">
                閉じる
              </Button>
            </div>
            <Steps />
            <HostActions />
          </Dialog>
        </Modal>
      </ModalOverlay>
    </DialogTrigger>
  );
}

type ActProps = {
  action: AdminAction;
  tone?: "primary" | "danger";
  /** 押せないわけ。あれば押せず、押せないあいだ、ボタンの説明として読み上げる。 */
  blocked?: string;
  children: ReactNode;
};

/** 司会者の操作のボタン。返事待ちは isPending、押せないとき（つながっていない、`blocked` のわけがある）は押しても送らない。 */
export function Act({ action, tone, blocked, children }: ActProps): JSX.Element {
  const live = useAtomValue(atoms.live);
  const busy = useAtomValue(atoms.adminBusy);
  const request = useSetAtom(atoms.requestAdmin);
  return (
    <SoftButton
      className={`button ${tone ?? "plain"}`}
      isPending={busy}
      offline={!live}
      reason={blocked}
      onPress={() => request(action)}
    >
      {children}
    </SoftButton>
  );
}

/** ゲームを始める（デモからも）。チームに入っている人がいなければ始められない。 */
export function StartGame({ tone, children }: Pick<ActProps, "tone" | "children">): JSX.Element {
  const noMembers = useAtomValue(atoms.noMembers);
  return (
    <Act
      action={{ kind: "startGame" }}
      tone={tone}
      blocked={noMembers ? "参加者が1人もいないため開始できません" : undefined}
    >
      {children}
    </Act>
  );
}

// デモ中にも出すもの（ロビーのチーム追加、開示の取り消し）
function AddTeam() {
  const teamCount = useAtomValue(atoms.teamIds).length;
  return (
    <Act
      action={{ kind: "addTeam" }}
      blocked={teamCount >= MAX_TEAMS ? `チームは最大${MAX_TEAMS}つまでです` : undefined}
    >
      チームを追加
    </Act>
  );
}

/** チームを減らせない訳の読み上げ。 */
const REMOVE_TEAM_BLOCKED = {
  fewest: `チームは最小${MIN_TEAMS}つ必要です`,
  occupied: "最後のチームにメンバーがいるため減らせません。先に移動してもらってください",
} as const;

/** 最後のチームを外す。誰もいないチームだけ（入っている人がいれば、先にチームを変えてもらう）。 */
function RemoveTeam() {
  const block = useAtomValue(atoms.removeTeamBlocked);
  return (
    <Act action={{ kind: "removeTeam" }} blocked={block === null ? undefined : REMOVE_TEAM_BLOCKED[block]}>
      チームを減らす
    </Act>
  );
}

function UndoReveal() {
  return <Act action={{ kind: "undo" }}>元に戻す（答え合わせ前へ）</Act>;
}

/** デモ中の操作。デモを始めた局面（ロビーか開示のあと）の操作も残す。 */
function PracticeActions({ revealed }: { revealed: boolean }) {
  const phase = useAtomValue(atoms.phase);
  return (
    <>
      <Panel title="練習">
        <p className="sheet-note">練習モードです（本番のスコアには影響しません）</p>
        {revealed ? (
          <Act action={{ kind: "demoRetry" }} tone="primary">
            やり直す
          </Act>
        ) : (
          <Act action={{ kind: "demoReveal" }} tone="primary">
            答え合わせ（練習）
          </Act>
        )}
        <Act action={{ kind: "demoEnd" }}>練習を終了</Act>
      </Panel>
      {phase === "lobby" && (
        <Panel title="ゲーム">
          <AddTeam />
          <StartGame>練習を終えて本番を開始</StartGame>
        </Panel>
      )}
      {phase === "revealed" && (
        <Panel title="いまの曲">
          <UndoReveal />
        </Panel>
      )}
    </>
  );
}

function LobbyActions() {
  const settings = useAtomValue(atoms.settings)!;
  const request = useSetAtom(atoms.requestAdmin);
  const live = useAtomValue(atoms.live);
  const offlineReason = useOfflineReason(live);
  const teamCount = useAtomValue(atoms.teamIds).length;
  return (
    <>
      <Panel title="ゲーム">
        <StartGame tone="primary">ゲームを開始</StartGame>
        <Practice />
      </Panel>
      <Panel title={`チーム（${teamCount}）`}>
        {/* デモ中はチームを減らせない（サーバーが断る）ので、減らすのはロビーでだけ */}
        <div className="act-pair">
          <AddTeam />
          <RemoveTeam />
        </div>
      </Panel>
      <Panel title="設定">
        {/* 返事待ちのあいだに選んでも requestAdmin が捨てる。つながっていないあいだも、無効にすると選んだ項目からフォーカスが
            外れるので、読むだけにしてわけを読み上げる */}
        <SettingsFields
          value={settings}
          isReadOnly={!live}
          aria-describedby={offlineReason}
          onChange={(change) => request({ kind: "updateSettings", settings: change })}
        />
        <OfflineReason id={offlineReason} />
      </Panel>
    </>
  );
}

/** 司会パネルの1区画。操作する対象ごとに分ける。 */
function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="host-panel" aria-label={title}>
      <h3>{title}</h3>
      <div className="actions">{children}</div>
    </section>
  );
}

const STEPS = ["曲を選ぶ", "BET", "歌う", "結果"] as const;
const STEP_OF: Partial<Record<Stage, number>> = { waiting: 0, titleShown: 1, betting: 1, locked: 2, revealed: 3 };

function Steps() {
  const stage = useAtomValue(atoms.stage);
  const round = useAtomValue(atoms.round);
  const songCount = useAtomValue(atoms.songCount)!;
  const now = stage === undefined ? undefined : STEP_OF[stage];
  if (now === undefined) return null;
  return (
    <ol className="host-steps" aria-label={`ラウンド ${round}/${songCount} の流れ`}>
      {STEPS.map((step, index) => (
        <li key={step} aria-current={index === now ? "step" : undefined} data-done={index < now || undefined}>
          {step}
        </li>
      ))}
    </ol>
  );
}

const SONG_STATUS: Partial<Record<Stage, string>> = {
  titleShown: "盤面を公開中（BETスタート待ち）",
  betting: "BET受付中（時間が来ると自動で締め切り）",
  revealed: "答え合わせ済み",
};

/** いまの曲。曲名は締め切るまで盤面に出ないので、司会者はここで確かめる。 */
function CurrentSong({ children }: { children: ReactNode }) {
  const stage = useAtomValue(atoms.stage)!;
  const { dataset, song } = useAtomValue(atoms.table);
  const sync = useAtomValue(atoms.sync);
  const sung =
    sync === null ? "BET受付終了（同期スタート待ち）" : sync.ended ? "歌唱中（自動同期は終了）" : "歌唱中（同期中）";
  return (
    <Panel title="いまの曲">
      <dl className="host-song">
        <dt>曲</dt>
        <dd>
          <strong>{song?.title}</strong>
          <small>{dataset?.artist.name}</small>
        </dd>
        <dt>状態</dt>
        <dd>{stage === "locked" ? sung : SONG_STATUS[stage]}</dd>
      </dl>
      {children}
    </Panel>
  );
}

function SongList() {
  const songs = useAtomValue(atoms.setlist);
  const pickable = useAtomValue(atoms.canPickSong);
  const [pick, setPick] = useAtom(atoms.songPick);
  const play = useSetAtom(atoms.playSong);
  const live = useAtomValue(atoms.live);
  const busy = useAtomValue(atoms.adminBusy);
  if (!pickable) return null;
  // 選んだ曲がもう流した曲になったら、選んでいないのと同じ
  const chosen = songs.find((song) => song.key === pick && !song.played);
  const left = songs.some((song) => !song.played);
  return (
    <Panel title="曲の一覧">
      {left ? (
        <RadioGroup className="picker songs" value={chosen?.key ?? null} onChange={setPick}>
          <Label>次に流す曲を選ぶ</Label>
          {songs.map((song) => (
            <Radio key={song.key} value={song.key} className="pick song-pick" isDisabled={song.played}>
              <span className="song-pick-title">{song.title}</span>
              <small>{song.artist}</small>
              {song.played && <span className="played">済</span>}
            </Radio>
          ))}
        </RadioGroup>
      ) : (
        <p className="sheet-note">用意した曲をすべて流しました。「ゲームを終了」で最終結果へ進めます。</p>
      )}
      {left && (
        <SoftButton
          className="button primary"
          isPending={busy}
          offline={!live}
          reason={chosen ? undefined : "曲を選んでください"}
          onPress={() => chosen && play(chosen)}
        >
          この曲の盤面を出す
        </SoftButton>
      )}
    </Panel>
  );
}

function Practice() {
  return <Act action={{ kind: "demoStart" }}>練習モード（ルール説明）</Act>;
}

function Abort() {
  return (
    <Act action={{ kind: "abort" }} tone="danger">
      この曲を中断（賭けを全額返還）
    </Act>
  );
}

function WaitingActions() {
  const more = useAtomValue(atoms.moreSongs);
  return (
    <>
      <SongList />
      <Panel title="ゲーム">
        {!more && <p className="sheet-note">設定した曲数をすべて終了しました。</p>}
        <Practice />
        <Act action={{ kind: "end" }} tone={more ? "danger" : "primary"}>
          {more ? "ゲームを終了" : "最終結果へ"}
        </Act>
      </Panel>
    </>
  );
}

function TitleActions() {
  return (
    <CurrentSong>
      <Act action={{ kind: "betStart" }} tone="primary">
        BETスタート
      </Act>
      <Act action={{ kind: "undo" }}>元に戻す（選曲前へ）</Act>
    </CurrentSong>
  );
}

function BettingActions() {
  return (
    <CurrentSong>
      <Abort />
    </CurrentSong>
  );
}

function LockedActions() {
  const synced = useAtomValue(atoms.sync) !== null;
  return (
    <CurrentSong>
      {synced ? (
        <p className="sheet-note">タイミング補正と手動発光は、盤面の下の帯で行えます。</p>
      ) : (
        <Act action={{ kind: "syncStart" }} tone="primary">
          同期スタート（曲の再生と同時に押す）
        </Act>
      )}
      <Act action={{ kind: "reveal" }} tone={synced ? "primary" : undefined}>
        答え合わせ
      </Act>
      <Abort />
    </CurrentSong>
  );
}

function RevealedActions() {
  const more = useAtomValue(atoms.moreSongs);
  return (
    <>
      <CurrentSong>
        <UndoReveal />
      </CurrentSong>
      <SongList />
      <Panel title="ゲーム">
        {!more && (
          <Act action={{ kind: "final" }} tone="primary">
            最終結果へ
          </Act>
        )}
        <Practice />
        {more && (
          <Act action={{ kind: "end" }} tone="danger">
            ゲームを終了
          </Act>
        )}
      </Panel>
    </>
  );
}

function FinishedActions() {
  return (
    <Panel title="ゲーム">
      <Act action={{ kind: "playAgain" }} tone="primary">
        もう一度遊ぶ
      </Act>
      <Act action={{ kind: "undo" }}>元に戻す（ゲームを続ける）</Act>
      <Act action={{ kind: "close" }} tone="danger">
        ルームを閉じる（結果のみ残す）
      </Act>
    </Panel>
  );
}

function ClosedNote() {
  return <p className="sheet-note">このルームは終了しています。</p>;
}

const ACTIONS: Record<Stage, () => JSX.Element> = {
  practicing: () => <PracticeActions revealed={false} />,
  practiceRevealed: () => <PracticeActions revealed />,
  lobby: LobbyActions,
  waiting: WaitingActions,
  titleShown: TitleActions,
  betting: BettingActions,
  locked: LockedActions,
  revealed: RevealedActions,
  finished: FinishedActions,
  closed: ClosedNote,
};

function HostActions() {
  const stage = useAtomValue(atoms.stage);
  if (stage === undefined) return null;
  const Actions = ACTIONS[stage];
  return <Actions />;
}
