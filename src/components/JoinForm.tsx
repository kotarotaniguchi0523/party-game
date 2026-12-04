import { useServerFn } from "@tanstack/react-start";
import { Suspense, use, useState } from "react";
import { Button, Form, Input, Label, Radio, RadioGroup, TextField } from "react-aria-components";
import * as v from "valibot";
import { unlockAudio } from "../client/effects/sound";
import { savePass } from "../client/pass";
import type { Pass, PeekRoomResult, RoomPeek } from "../shared/protocol";
import { NICKNAME_MAX, NicknameSchema, RoomCodeSchema } from "../shared/rules";
import { joinRoom, peekRoom } from "../server/rooms";
import { teamStyle } from "./team";

const STARTED = "ゲームが始まっているので参加できません";
const NOT_FOUND = "ルームが見つかりません";

type Props = { code: string; onJoined: (pass: Pass) => void };

/** 参加証がない端末の入口。ルームをのぞいてチームを出し、ニックネームとチームを選んで入る。 */
export function JoinForm({ code, onJoined }: Props) {
  const peek = useServerFn(peekRoom);
  const [room] = useState((): Promise<PeekRoomResult | { error: "network" }> =>
    v.is(RoomCodeSchema, code)
      ? peek({ data: { code } }).catch(() => ({ error: "network" as const }))
      : Promise.resolve({ error: "notFound" as const }),
  );
  return (
    <main className="page">
      <p className="page-kicker">部屋番号</p>
      <h1 className="page-code">{code}</h1>
      <Suspense fallback={<p className="page-note">ルームを確かめています…</p>}>
        <JoinFields code={code} room={room} onJoined={onJoined} />
      </Suspense>
    </main>
  );
}

function JoinFields({ code, room, onJoined }: Props & { room: Promise<PeekRoomResult | { error: "network" }> }) {
  const peek = use(room);
  if ("error" in peek) {
    return <Stop text={peek.error === "notFound" ? NOT_FOUND : "つながりませんでした。読み込み直してください"} />;
  }
  if (peek.phase !== "lobby") return <Stop text={STARTED} />;
  return <Fields code={code} teams={peek.teams} onJoined={onJoined} />;
}

function Stop({ text }: { text: string }) {
  return (
    <div className="stop">
      <p role="alert">{text}</p>
      <a className="button plain" href="/">
        トップへ戻る
      </a>
    </div>
  );
}

function Fields({ code, teams, onJoined }: Props & { teams: RoomPeek["teams"] }) {
  const join = useServerFn(joinRoom);
  const [nickname, setNickname] = useState("");
  const [teamId, setTeamId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = v.is(NicknameSchema, nickname) && teamId !== null && !busy;
  return (
    <Form
      className="join-form"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!ready) return;
        // iPhone は最初のタップまで音が出ないので、参加のタップで音を有効にする
        unlockAudio();
        setBusy(true);
        setError(null);
        try {
          const result = await join({ data: { code, nickname: nickname.trim(), teamId } });
          if ("error" in result) {
            setError(
              result.error === "started"
                ? STARTED
                : result.error === "notFound"
                  ? NOT_FOUND
                  : "参加できませんでした。ニックネームとチームを確かめてください",
            );
            setBusy(false);
            return;
          }
          savePass(result.pass);
          onJoined(result.pass);
        } catch {
          setError("つながりませんでした。もう一度押してください");
          setBusy(false);
        }
      }}
    >
      <TextField className="field" value={nickname} onChange={setNickname} maxLength={NICKNAME_MAX} isRequired>
        <Label>ニックネーム（{NICKNAME_MAX}文字まで）</Label>
        <Input autoComplete="nickname" placeholder="例: たろう" />
      </TextField>
      <RadioGroup className="picker" value={teamId} onChange={setTeamId} isRequired>
        <Label>チームを選ぶ</Label>
        {teams.map((team, index) => (
          <Radio key={team.id} value={team.id} className="pick team-pick" style={teamStyle(index)}>
            {team.name}
            <small>{team.memberCount}人</small>
          </Radio>
        ))}
      </RadioGroup>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <Button type="submit" className="button primary big" isDisabled={!ready}>
        {busy ? "参加しています…" : "参加する"}
      </Button>
    </Form>
  );
}
