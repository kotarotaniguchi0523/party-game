import { useAtomValue, useSetAtom } from "jotai/react";
import {
  Button,
  Dialog,
  DialogTrigger,
  Form,
  Heading,
  Input,
  Label,
  Modal,
  ModalOverlay,
  Radio,
  RadioGroup,
  TextField,
} from "react-aria-components";
import { useState } from "react";
import * as atoms from "../client/atoms";
import { NICKNAME_MAX } from "../shared/rules";
import { teamStyle } from "./team";

/** S3 ロビー。部屋番号、チームとメンバー、いまの設定。チームとニックネームはここでだけ変えられる。 */
export function Lobby() {
  const view = useAtomValue(atoms.snapshot)!;
  const me = useAtomValue(atoms.me);
  const hostMode = useAtomValue(atoms.hostMode);
  const { initialCoins, songCount, betSeconds } = view.settings;
  return (
    <>
      <main className="screen lobby">
        <section className="room-code">
          <p>部屋番号</p>
          <strong>{view.code}</strong>
          <p>この番号で、各自のスマホから入ってもらいます</p>
        </section>
        {!hostMode && <p className="hint">司会者モードをオンにすると進行できます（右上のメニュー）</p>}
        <section className="lobby-teams" aria-label="チーム">
          {view.teams.map((team, index) => {
            const members = view.members.filter((member) => member.teamId === team.id);
            return (
              <div key={team.id} className="lobby-team" style={teamStyle(index)}>
                <h2>
                  {team.name}
                  <small>{members.length}人</small>
                </h2>
                <ul>
                  {members.map((member) => (
                    <li key={member.id} data-me={member.id === me?.id || undefined}>
                      {member.nickname}
                      {member.id === me?.id && <span className="you">あなた</span>}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </section>
        <section className="lobby-settings">
          <h2>いまの設定</h2>
          <dl>
            <dt>初期コイン</dt>
            <dd>{initialCoins.toLocaleString()}枚</dd>
            <dt>曲数</dt>
            <dd>{songCount}曲</dd>
            <dt>制限時間</dt>
            <dd>{betSeconds}秒</dd>
          </dl>
        </section>
      </main>
      <footer className="dock">
        <ChangeTeam />
        <ChangeNickname />
      </footer>
    </>
  );
}

function ChangeTeam() {
  const view = useAtomValue(atoms.snapshot)!;
  const me = useAtomValue(atoms.me);
  const update = useSetAtom(atoms.updateMember);
  return (
    <DialogTrigger>
      <Button className="button plain">チームを変更</Button>
      <ModalOverlay className="confirm-overlay" isDismissable>
        <Modal className="confirm">
          <Dialog className="confirm-dialog">
            {({ close }) => (
              <>
                <Heading slot="title">チームを変更</Heading>
                <RadioGroup
                  className="picker"
                  aria-label="チーム"
                  value={me?.teamId ?? null}
                  onChange={(teamId) => {
                    update({ teamId });
                    close();
                  }}
                >
                  {view.teams.map((team, index) => (
                    <Radio key={team.id} value={team.id} className="pick team-pick" style={teamStyle(index)}>
                      {team.name}
                    </Radio>
                  ))}
                </RadioGroup>
                <Button className="button plain" slot="close">
                  やめる
                </Button>
              </>
            )}
          </Dialog>
        </Modal>
      </ModalOverlay>
    </DialogTrigger>
  );
}

function ChangeNickname() {
  return (
    <DialogTrigger>
      <Button className="button plain">ニックネーム変更</Button>
      <ModalOverlay className="confirm-overlay" isDismissable>
        <Modal className="confirm">
          <Dialog className="confirm-dialog">{({ close }) => <NicknameForm close={close} />}</Dialog>
        </Modal>
      </ModalOverlay>
    </DialogTrigger>
  );
}

function NicknameForm({ close }: { close: () => void }) {
  const me = useAtomValue(atoms.me);
  const update = useSetAtom(atoms.updateMember);
  const [nickname, setNickname] = useState(me?.nickname ?? "");
  return (
    <Form
      onSubmit={(event) => {
        event.preventDefault();
        if (nickname.trim()) update({ nickname: nickname.trim() });
        close();
      }}
    >
      <Heading slot="title">ニックネーム変更</Heading>
      <TextField
        className="field"
        value={nickname}
        onChange={setNickname}
        maxLength={NICKNAME_MAX}
        isRequired
        autoFocus
      >
        <Label>ニックネーム（{NICKNAME_MAX}文字まで）</Label>
        <Input />
      </TextField>
      <div className="confirm-buttons">
        <Button className="button plain" slot="close">
          やめる
        </Button>
        <Button className="button primary" type="submit" isDisabled={!nickname.trim()}>
          変更する
        </Button>
      </div>
    </Form>
  );
}
