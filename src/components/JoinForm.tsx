import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { startTransition, Suspense, use, useState, type ReactNode } from "react";
import { Button, Form, Label, RadioGroup } from "react-aria-components";
import * as v from "valibot";
import { unlockAudio } from "../client/effects/sound";
import { savePass } from "../client/pass";
import type { JoinRoomResult, Pass, PeekRoomResult, RoomPeek } from "../shared/protocol";
import { NicknameSchema, RoomCodeSchema } from "../shared/rules";
import { joinRoom, peekRoom } from "../server/rooms.functions";
import { NicknameField, TeamRadio } from "./MemberFields";

/** 参加できなかった理由ごとの文言。 */
const JOIN_ERROR: Record<Extract<JoinRoomResult, { error: string }>["error"], string> = {
  notFound: "ルームが見つかりません",
  started: "ゲームが始まっているので参加できません",
  full: "このルームは満員です",
  invalid: "参加できませんでした。ニックネームとチームを確かめてください",
};

type Props = { code: string; onJoined: (pass: Pass) => void };

/** 参加証がない端末の入口。ルームをのぞいてチームを出し、ニックネームとチームを選んで入る。 */
export function JoinForm({ code, onJoined }: Props) {
  const peek = useServerFn(peekRoom);
  const look = (): Promise<PeekRoomResult | { error: "network" }> =>
    v.is(RoomCodeSchema, code)
      ? peek({ data: { code } }).catch(() => ({ error: "network" as const }))
      : Promise.resolve({ error: "notFound" as const });
  const [room, setRoom] = useState(look);
  // のぞき直す。チームが増えた、前のゲームが終わってロビーに戻った、を拾う
  const refresh = () => startTransition(() => setRoom(look()));
  return (
    <main className="page">
      <p className="page-kicker">部屋番号</p>
      <h1 className="page-code">{code}</h1>
      <Suspense fallback={<p className="page-note">ルームを確かめています…</p>}>
        <JoinFields code={code} room={room} onJoined={onJoined} onRefresh={refresh} />
      </Suspense>
    </main>
  );
}

type FieldsProps = Props & { onRefresh: () => void };

function JoinFields({
  code,
  room,
  onJoined,
  onRefresh,
}: FieldsProps & { room: Promise<PeekRoomResult | { error: "network" }> }) {
  const peek = use(room);
  const stop = (text: string) => (
    <Stop text={text}>
      <Button className="button plain" onPress={onRefresh}>
        もう一度確かめる
      </Button>
      <Link to="/" className="button plain">
        トップへ戻る
      </Link>
    </Stop>
  );
  if ("error" in peek && peek.error === "network") return stop("つながりませんでした");
  // 閉じたルームはもうロビーに戻らないので、ないルームと同じに扱う。終わったルームは「もう一度遊ぶ」でロビーに戻れる
  if ("error" in peek || peek.phase === "closed") return stop(JOIN_ERROR.notFound);
  if (peek.phase !== "lobby") return stop(JOIN_ERROR.started);
  return <Fields code={code} teams={peek.teams} onJoined={onJoined} onRefresh={onRefresh} />;
}

/** 先に進めないときの知らせ。そこからどうするかのボタンは呼ぶ側が渡す。 */
export function Stop({ text, children }: { text: string; children: ReactNode }) {
  return (
    <div className="stop">
      <p role="alert">{text}</p>
      {children}
    </div>
  );
}

function Fields({ code, teams, onJoined, onRefresh }: FieldsProps & { teams: RoomPeek["teams"] }) {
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
          const result = await join({ data: { code, nickname, teamId } });
          if ("error" in result) {
            setError(JOIN_ERROR[result.error]);
            setBusy(false);
            // 断られたのは、のぞいたときから様子が変わったため。チームと局面を取り直す
            onRefresh();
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
      <NicknameField value={nickname} onChange={setNickname} placeholder="例: たろう" />
      <RadioGroup className="picker" value={teamId} onChange={setTeamId} isRequired>
        <Label>チームを選ぶ</Label>
        {teams.map((team, index) => (
          <TeamRadio key={team.id} team={team} color={index}>
            <small>{team.memberCount}人</small>
          </TeamRadio>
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
