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
import type { Dataset } from "../shared/dataset";
import type { AdminAction } from "../shared/protocol";
import { MAX_TEAMS, MIN_TEAMS, songsLeft } from "../shared/rules";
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
function StartGame({ tone, children }: Pick<ActProps, "tone" | "children">) {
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
    <div className="actions">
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
      {phase === "lobby" && (
        <>
          <StartGame>練習を終えて本番を開始</StartGame>
          <AddTeam />
        </>
      )}
      {phase === "revealed" && <UndoReveal />}
      <Act action={{ kind: "demoEnd" }}>練習を終了</Act>
    </div>
  );
}

/** ロビーの操作（設定、チームの増減、デモ、開始）。 */
function LobbyActions() {
  const settings = useAtomValue(atoms.settings)!;
  const request = useSetAtom(atoms.requestAdmin);
  const live = useAtomValue(atoms.live);
  const offlineReason = useOfflineReason(live);
  return (
    <div className="actions">
      {/* 返事待ちのあいだに選んでも requestAdmin が捨てる。つながっていないあいだも、無効にすると選んだ項目からフォーカスが
          外れるので、読むだけにしてわけを読み上げる */}
      <SettingsFields
        value={settings}
        isReadOnly={!live}
        aria-describedby={offlineReason}
        onChange={(change) => request({ kind: "updateSettings", settings: change })}
      />
      <OfflineReason id={offlineReason} />
      {/* デモ中はチームを減らせない（サーバーが断る）ので、減らすのはロビーでだけ */}
      <div className="act-pair">
        <AddTeam />
        <RemoveTeam />
      </div>
      <Act action={{ kind: "demoStart" }}>練習モード（ルール説明）</Act>
      <StartGame tone="primary">ゲームを開始</StartGame>
    </div>
  );
}

function HostActions() {
  const stage = useAtomValue(atoms.stage);
  const settings = useAtomValue(atoms.settings)!;
  const played = useAtomValue(atoms.played)!;

  const more = songsLeft(played, settings);
  switch (stage) {
    case "practicing":
    case "practiceRevealed":
      return <PracticeActions revealed={stage === "practiceRevealed"} />;
    case "lobby":
      return <LobbyActions />;
    case "waiting":
      return (
        <div className="actions">
          {more ? (
            <>
              <ArtistPicker />
              <SongPicker kind="showTitle" label="盤面を出す" />
            </>
          ) : (
            <p className="sheet-note">設定した曲数をすべて終了しました。「終了」で最終結果へ進みます。</p>
          )}
          <Act action={{ kind: "demoStart" }}>練習モード（ルール説明）</Act>
          <Act action={{ kind: "end" }} tone="danger">
            終了
          </Act>
        </div>
      );
    case "titleShown":
      return (
        <div className="actions">
          <PickedSong />
          <Act action={{ kind: "betStart" }} tone="primary">
            BETスタート
          </Act>
          <Act action={{ kind: "undo" }}>元に戻す（選曲前へ）</Act>
        </div>
      );
    case "betting":
      return (
        <div className="actions">
          <PickedSong />
          <Act action={{ kind: "abort" }} tone="danger">
            この曲を中断（賭けを全額返還）
          </Act>
        </div>
      );
    case "locked":
      return (
        <div className="actions">
          <SyncStart />
          <Act action={{ kind: "reveal" }} tone="primary">
            答え合わせ
          </Act>
          <Act action={{ kind: "abort" }} tone="danger">
            この曲を中断（賭けを全額返還）
          </Act>
        </div>
      );
    case "revealed":
      return (
        <div className="actions">
          {more ? (
            <>
              <SongPicker kind="nextSong" label="次の曲へ" />
              <ArtistPicker />
            </>
          ) : (
            <Act action={{ kind: "final" }} tone="primary">
              最終結果へ
            </Act>
          )}
          <UndoReveal />
          <Act action={{ kind: "demoStart" }}>練習モード（ルール説明）</Act>
          {more && (
            <Act action={{ kind: "end" }} tone="danger">
              終了
            </Act>
          )}
        </div>
      );
    case "finished":
      return (
        <div className="actions">
          <Act action={{ kind: "playAgain" }} tone="primary">
            もう一度遊ぶ
          </Act>
          <Act action={{ kind: "undo" }}>元に戻す（ゲームを続ける）</Act>
          <Act action={{ kind: "close" }} tone="danger">
            ルームを閉じる（結果のみ残す）
          </Act>
        </div>
      );
    case "closed":
      return <p className="sheet-note">このルームは終了しています。</p>;
    case undefined:
      return null;
  }
}

/** 選んだ曲。盤面には締め切るまで曲名が出ないので、司会者はここで確かめる。 */
function PickedSong() {
  const { song } = useAtomValue(atoms.table);
  return <p className="sheet-note">選択中: {song?.title}（曲名はBET締め切り後に公開）</p>;
}

/** 同期開始（F24）。始めたあとの操作は盤面の下に出る。 */
function SyncStart() {
  const sync = useAtomValue(atoms.sync);
  if (sync?.ended) return <p className="sheet-note">自動同期を終了しました。盤面下から手動で光らせられます。</p>;
  if (sync !== null) return <p className="sheet-note">同期中です。タイミング補正や手動発光は盤面下で行えます。</p>;
  return (
    <Act action={{ kind: "syncStart" }} tone="primary">
      同期スタート（曲の再生と同時に押す）
    </Act>
  );
}

function ArtistPicker() {
  const artistId = useAtomValue(atoms.artistId) ?? null;
  const datasets = useAtomValue(atoms.data);
  const request = useSetAtom(atoms.requestAdmin);
  const live = useAtomValue(atoms.live);
  const offlineReason = useOfflineReason(live);
  // 設定と同じく、返事待ちのあいだもつながっていないあいだも無効にしない（選んだ歌手からフォーカスが外れる）
  return (
    <RadioGroup
      className="picker"
      value={artistId}
      isReadOnly={!live}
      aria-describedby={offlineReason}
      onChange={(next) => request({ kind: "changeArtist", artistId: next })}
    >
      <Label>{artistId ? "歌手を変える" : "歌手を選ぶ"}</Label>
      {datasets.map(({ artist }) => (
        <Radio key={artist.id} value={artist.id} className="pick">
          {artist.name}
        </Radio>
      ))}
      <OfflineReason id={offlineReason} />
    </RadioGroup>
  );
}

function SongPicker({ kind, label }: { kind: "showTitle" | "nextSong"; label: string }) {
  const { dataset } = useAtomValue(atoms.table);
  if (!dataset) return <p className="sheet-note">先に歌手を選んでください。</p>;
  // 曲の ID は歌手ごとに付いている。歌手を変えたら、選びかけの曲は捨てる
  return <Songs key={dataset.artist.id} dataset={dataset} kind={kind} label={label} />;
}

function Songs({ dataset, kind, label }: { dataset: Dataset; kind: "showTitle" | "nextSong"; label: string }) {
  const { songs } = dataset;
  const playedSongIds = useAtomValue(atoms.playedSongIds)!;
  const [pick, setPick] = useAtom(atoms.songPick(kind));
  // 歌手を変えたら、選びかけの曲は捨てる（曲の ID は歌手ごとに付いている）
  const songId = pick?.artistId === dataset.artist.id ? pick.songId : null;
  const played = new Set(playedSongIds);
  if (songs.every((song) => played.has(song.id))) {
    return <p className="sheet-note">この歌手の曲はすべて使用済みです。別の歌手を選ぶか終了してください。</p>;
  }
  // 選んでいないか、選んだ曲がもう流した曲になったときは押せない
  const noSong = songId === null || played.has(songId);
  return (
    <>
      <RadioGroup
        className="picker songs"
        value={songId}
        onChange={(chosen) => setPick({ artistId: dataset.artist.id, songId: chosen })}
      >
        <Label>曲を選ぶ（{dataset.artist.name}）</Label>
        {songs.map((song) => (
          <Radio key={song.id} value={song.id} className="pick" isDisabled={played.has(song.id)}>
            {song.title}
            {played.has(song.id) && <span className="played">済</span>}
          </Radio>
        ))}
      </RadioGroup>
      <Act action={{ kind, songId: songId ?? "" }} tone="primary" blocked={noSong ? "曲を選んでください" : undefined}>
        {label}
      </Act>
    </>
  );
}

const next = (note: string, button: ReactNode) => (
  <div className="host-progress" role="group" aria-label="司会の進行">
    <span>{note}</span>
    {button}
  </div>
);

export function HostProgress(): JSX.Element | null {
  const stage = useAtomValue(atoms.stage);
  const settings = useAtomValue(atoms.settings)!;
  const played = useAtomValue(atoms.played)!;
  const singing = useAtomValue(atoms.singing);
  const open = useSetAtom(atoms.hostSheetOpen);
  switch (stage) {
    case "lobby":
      return next("全員がそろったら", <StartGame tone="primary">ゲームを開始</StartGame>);
    case "waiting":
    case "revealed":
      if (!songsLeft(played, settings)) {
        return next(
          "全曲終了",
          <Act action={{ kind: stage === "waiting" ? "end" : "final" }} tone="primary">
            最終結果へ
          </Act>,
        );
      }
      return next(
        `残り${settings.songCount - played}曲`,
        <Button className="button primary" onPress={() => open(true)}>
          {played ? "次の曲を選ぶ" : "曲を選ぶ"}
        </Button>,
      );
    case "titleShown":
      return next(
        "盤面を確認したら",
        <Act action={{ kind: "betStart" }} tone="primary">
          BETスタート
        </Act>,
      );
    case "betting":
      return next(
        "時間が来ると自動で締め切ります",
        <Button className="button plain" onPress={() => open(true)}>
          中断メニュー
        </Button>,
      );
    case "locked":
      return singing
        ? next(
            "歌い終わったら",
            <Act action={{ kind: "reveal" }} tone="primary">
              答え合わせ
            </Act>,
          )
        : next(
            "曲の再生と同時に",
            <Act action={{ kind: "syncStart" }} tone="primary">
              同期スタート
            </Act>,
          );
    case "practicing":
      return next(
        "練習中",
        <Act action={{ kind: "demoReveal" }} tone="primary">
          答え合わせ（練習）
        </Act>,
      );
    case "practiceRevealed":
      return next(
        "練習結果",
        <Act action={{ kind: "demoEnd" }} tone="primary">
          練習を終了
        </Act>,
      );
    case "finished":
      return next(
        "最終結果",
        <Act action={{ kind: "playAgain" }} tone="primary">
          もう一度遊ぶ
        </Act>,
      );
    default:
      return null;
  }
}
