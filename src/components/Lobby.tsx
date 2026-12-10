import { useAtom, useAtomValue, useSetAtom } from "jotai/react";
import { Button, DialogTrigger, Form, Heading, RadioGroup } from "react-aria-components";
import type { JSX } from "react";
import * as v from "valibot";
import * as atoms from "../client/atoms";
import { keepFields } from "../client/form-action";
import type { Member, Team } from "../shared/protocol";
import { NicknameSchema } from "../shared/rules";
import { CenteredDialog } from "./ConfirmDialog";
import { Hoard } from "./Dressing";
import { LOBBY_HOARD } from "./hoards";
import { NicknameField, NoTeamRadio, TeamRadio } from "./MemberFields";
import { useOfflineReason } from "../client/hooks";
import { OfflineReason } from "./SoftButton";
import { choiceOf, formatCoins, NICKNAME_FIELD, teamIdOf } from "./team";

/** S3 ロビー。部屋番号、チームとメンバー、いまの設定。チームとニックネームはここでだけ変えられる。 */
export function Lobby(): JSX.Element {
  const code = useAtomValue(atoms.code);
  const teams = useAtomValue(atoms.roomTeams)!;
  const { initialCoins, songCount, betSeconds } = useAtomValue(atoms.settings)!;
  return (
    <>
      <main className="screen">
        <section className="room-code">
          <p>部屋番号</p>
          <strong className="gold-text">{code}</strong>
          <p>この番号で、各自のスマホから入ってもらいます</p>
        </section>
        <LobbyHost />
        <section className="lobby-teams" aria-label="チーム">
          {teams.map((team, index) => (
            <LobbyTeam key={team.id} team={team} color={index} />
          ))}
        </section>
        <Teamless />
        <section className="lobby-settings">
          <h2 className="ribbon">いまの設定</h2>
          <dl>
            <dt>初期コイン</dt>
            <dd>{formatCoins(initialCoins)}枚</dd>
            <dt>曲数</dt>
            <dd>{songCount}曲</dd>
            <dt>制限時間</dt>
            <dd>{betSeconds}秒</dd>
          </dl>
        </section>
      </main>
      <footer className="dock">
        <MemberButtons />
      </footer>
    </>
  );
}

/** ロビーのチームの欄。チームの名前と、そのチームのメンバー（自分には印）。 */
function LobbyTeam({ team, color }: { team: Team; color: number }) {
  const members = useAtomValue(atoms.teamMembers(team.id));
  return (
    // 右下の角に、チームの色のチップと金貨の小さな山を敷く
    <Hoard sides={[[], LOBBY_HOARD]} height={0} team={color} className="lobby-team">
      <h2>
        {team.name}
        <small>{members.length}人</small>
      </h2>
      <MemberNames members={members} />
    </Hoard>
  );
}

/** いまの司会者。まだ誰もいなければ、司会者モードのオンのしかた。 */
function LobbyHost() {
  const host = useAtomValue(atoms.host);
  if (!host) return <p className="hint">司会者モードをオンにすると進行できます（右上のメニュー）</p>;
  return (
    <p className="lobby-host">
      司会者: {host.nickname}
      <You memberId={host.id} />
    </p>
  );
}

/** どのチームにも入っていないメンバー（司会だけをする人）。いなければ出さない。 */
function Teamless() {
  const members = useAtomValue(atoms.teamlessMembers);
  if (members.length === 0) return null;
  return (
    <section className="lobby-teamless">
      <h2>チームなし（司会だけ）</h2>
      <MemberNames members={members} />
    </section>
  );
}

/** メンバーの名前の並び。自分には印を付ける。 */
function MemberNames({ members }: { members: readonly Member[] }) {
  return (
    <ul>
      {members.map((member) => (
        <li key={member.id}>
          {member.nickname}
          <You memberId={member.id} />
        </li>
      ))}
    </ul>
  );
}

/** 自分なら「あなた」の印。 */
function You({ memberId }: { memberId: string }) {
  const myId = useAtomValue(atoms.myId);
  return memberId === myId && <span className="you">あなた</span>;
}

/** チームとニックネームの変更。ロビーと、ロビーから開いたデモで出す。切れているあいだの変更は届かないので押せない。 */
export function MemberButtons(): JSX.Element {
  return (
    <>
      <ChangeTeam />
      <ChangeNickname />
    </>
  );
}

function ChangeTeam() {
  const teams = useAtomValue(atoms.roomTeams)!;
  const me = useAtomValue(atoms.me);
  const update = useSetAtom(atoms.updateMember);
  const live = useAtomValue(atoms.live);
  const offlineReason = useOfflineReason(live);
  return (
    <DialogTrigger>
      <Button className="button plain" isDisabled={!live}>
        チームを変更
      </Button>
      <CenteredDialog>
        {({ close }) => (
          <>
            <Heading slot="title">チームを変更</Heading>
            <RadioGroup
              className="picker"
              aria-label="チーム"
              value={me && choiceOf(me.teamId)}
              isReadOnly={!live}
              aria-describedby={offlineReason}
              onChange={(choice) => {
                update({ teamId: teamIdOf(choice) });
                close();
              }}
            >
              {teams.map((team, index) => (
                <TeamRadio key={team.id} team={team} color={index} />
              ))}
              <NoTeamRadio />
              <OfflineReason id={offlineReason} />
            </RadioGroup>
            <Button className="button plain" slot="close">
              やめる
            </Button>
          </>
        )}
      </CenteredDialog>
    </DialogTrigger>
  );
}

function ChangeNickname() {
  const live = useAtomValue(atoms.live);
  return (
    <DialogTrigger>
      <Button className="button plain" isDisabled={!live}>
        ニックネーム変更
      </Button>
      <CenteredDialog>{({ close }) => <NicknameForm close={close} />}</CenteredDialog>
    </DialogTrigger>
  );
}

function NicknameForm({ close }: { close: () => void }) {
  const update = useSetAtom(atoms.updateMember);
  const [nickname, setNickname] = useAtom(atoms.nicknameDraft);
  const live = useAtomValue(atoms.live);
  const ready = v.is(NicknameSchema, nickname) && live;
  return (
    <Form
      ref={keepFields}
      action={(form) => {
        const typed = v.safeParse(NicknameSchema, form.get(NICKNAME_FIELD));
        if (typed.success && live) update({ nickname: typed.output });
        close();
      }}
    >
      <Heading slot="title">ニックネーム変更</Heading>
      {/* 開いたダイアログの入力欄へフォーカスを移す（ダイアログを開いたのは本人の操作） */}
      {/* oxlint-disable-next-line jsx-a11y/no-autofocus -- 本人が開いたニックネーム変更のダイアログで、入力欄へフォーカスを移す */}
      <NicknameField value={nickname} onChange={setNickname} autoFocus />
      <div className="confirm-buttons">
        <Button className="button plain" slot="close">
          やめる
        </Button>
        <Button className="button primary" type="submit" isDisabled={!ready}>
          変更する
        </Button>
      </div>
    </Form>
  );
}
