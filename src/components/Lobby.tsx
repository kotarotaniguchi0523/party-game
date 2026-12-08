import { useAtomValue, useSetAtom } from "jotai/react";
import { Button, DialogTrigger, Form, Heading, RadioGroup } from "react-aria-components";
import { useState } from "react";
import type { JSX } from "react";
import * as v from "valibot";
import * as atoms from "../client/atoms";
import type { Team } from "../shared/protocol";
import { NicknameSchema } from "../shared/rules";
import { CenteredDialog } from "./ConfirmDialog";
import { Hoard } from "./Dressing";
import { LOBBY_HOARD } from "./hoards";
import { NicknameField, NoTeamRadio, TeamRadio } from "./MemberFields";
import { formatCoins, NO_TEAM, teamIdOf } from "./team";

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
  const myId = useAtomValue(atoms.myId);
  return (
    // 右下の角に、チームの色のチップと金貨の小さな山を敷く
    <Hoard sides={[[], LOBBY_HOARD]} height={0} team={color} className="lobby-team">
      <h2>
        {team.name}
        <small>{members.length}人</small>
      </h2>
      <ul>
        {members.map((member) => (
          <li key={member.id}>
            {member.nickname}
            {member.id === myId && <span className="you">あなた</span>}
          </li>
        ))}
      </ul>
    </Hoard>
  );
}

/** いまの司会者。まだだれもいなければ、司会者モードのオンのしかた。 */
function LobbyHost() {
  const host = useAtomValue(atoms.host);
  const myId = useAtomValue(atoms.myId);
  if (!host) return <p className="hint">司会者モードをオンにすると進行できます（右上のメニュー）</p>;
  return (
    <p className="lobby-host">
      司会者: {host.nickname}
      {host.id === myId && <span className="you">あなた</span>}
    </p>
  );
}

/** どのチームにも入っていないメンバー（司会だけをする人）。いなければ出さない。 */
function Teamless() {
  const members = useAtomValue(atoms.teamlessMembers);
  const myId = useAtomValue(atoms.myId);
  if (members.length === 0) return null;
  return (
    <section className="lobby-teamless">
      <h2>チームなし（司会だけ）</h2>
      <ul>
        {members.map((member) => (
          <li key={member.id}>
            {member.nickname}
            {member.id === myId && <span className="you">あなた</span>}
          </li>
        ))}
      </ul>
    </section>
  );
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
  const myTeamId = useAtomValue(atoms.myTeamId);
  const teamless = useAtomValue(atoms.teamless);
  const update = useSetAtom(atoms.updateMember);
  const live = useAtomValue(atoms.live);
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
              value={teamless ? NO_TEAM : (myTeamId ?? null)}
              isDisabled={!live}
              onChange={(choice) => {
                update({ teamId: teamIdOf(choice) });
                close();
              }}
            >
              {teams.map((team, index) => (
                <TeamRadio key={team.id} team={team} color={index} />
              ))}
              <NoTeamRadio />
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
  const me = useAtomValue(atoms.me);
  const update = useSetAtom(atoms.updateMember);
  const [nickname, setNickname] = useState(me?.nickname ?? "");
  const live = useAtomValue(atoms.live);
  const ready = v.is(NicknameSchema, nickname) && live;
  return (
    <Form
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) update({ nickname });
        close();
      }}
    >
      <Heading slot="title">ニックネーム変更</Heading>
      {/* 開いたダイアログの入力欄へフォーカスを移す（ダイアログを開いたのは本人の操作） */}
      {/* oxlint-disable-next-line jsx-a11y/no-autofocus */}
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
