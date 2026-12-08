import { useServerFn } from "@tanstack/react-start";
import { startTransition, useActionState, useState, useTransition } from "react";
import type { JSX, ReactNode } from "react";
import { Button, Form, Label, RadioGroup } from "react-aria-components";
import * as v from "valibot";
import { unlockAudio } from "../client/effects/sound";
import type { JoinRoomResult, Pass, RoomPeek } from "../shared/protocol";
import { NicknameSchema } from "../shared/rules";
import { joinRoom } from "../server/rooms.functions";
import { ButtonLink } from "./ButtonLink";
import { NicknameField, NoTeamRadio, TeamRadio } from "./MemberFields";
import { NO_TEAM, teamIdOf } from "./team";

/** 参加できなかった理由ごとの文言。 */
const JOIN_ERROR: Record<Extract<JoinRoomResult, { error: string }>["error"], string> = {
  notFound: "ルームが見つかりません",
  started: "ゲームが始まっているので参加できません",
  full: "このルームは満員です",
  invalid: "参加できませんでした。ニックネームとチームを確かめてください",
};

/**
 * `onJoined` は参加証を置いてルームの画面に切り替え、`onRefresh` はルームをのぞき直す（チームが増えた、
 * 前のゲームが終わってロビーに戻った、を拾う）。どちらも画面が切り替わるまで待てるよう Promise を返す。
 */
type Props = { code: string; room: RoomPeek; onJoined: (pass: Pass) => Promise<void>; onRefresh: () => Promise<void> };

/** 参加証がない端末の入口。のぞいたルームのチームから、ニックネームとチームを選んで入る。 */
export function JoinForm({ code, room, onJoined, onRefresh }: Props): JSX.Element {
  // 終わったルームは「もう一度遊ぶ」でロビーに戻れるので、のぞき直せるようにしておく
  if (room.phase !== "lobby") {
    return (
      <Stop text={JOIN_ERROR.started}>
        <Retry onRetry={onRefresh}>もう一度確かめる</Retry>
        <HomeLink />
      </Stop>
    );
  }
  return <Fields code={code} room={room} onJoined={onJoined} onRefresh={onRefresh} />;
}

/** 先に進めないときの知らせ。そこからどうするかのボタンは呼ぶ側が渡す。 */
export function Stop({ text, children }: { text: string; children: ReactNode }): JSX.Element {
  return (
    <div className="stop">
      <p role="alert">{text}</p>
      {children}
    </div>
  );
}

/** トップへ戻るリンク。先に進めないときの知らせに添える。 */
export function HomeLink(): JSX.Element {
  return (
    <ButtonLink to="/" className="button plain">
      トップへ戻る
    </ButtonLink>
  );
}

/** 読み込み直しのボタン。読み込み直しが済むまで、押したことを見せて待たせる。 */
export function Retry({ onRetry, children }: { onRetry: () => Promise<void>; children: ReactNode }): JSX.Element {
  const [retrying, startRetrying] = useTransition();
  return (
    <Button className="button plain" isPending={retrying} onPress={() => startRetrying(onRetry)}>
      {retrying ? "確かめています…" : children}
    </Button>
  );
}

function Fields({ code, room, onJoined, onRefresh }: Props) {
  const join = useServerFn(joinRoom);
  const [nickname, setNickname] = useState("");
  // 選んだチームの ID か NO_TEAM（どのチームにも入らない）。まだ選んでいなければ null
  const [chosen, setChosen] = useState<string | null>(null);
  // 選んだあとに司会者がそのチームを減らしていたら（のぞき直して消えていたら）、選び直してもらう
  const choice = chosen === NO_TEAM || room.teams.some((team) => team.id === chosen) ? chosen : null;
  // 参加の Action。ルームの画面に切り替わるまで（断られたら、のぞき直すまで）`joining` で待たせ、断られたわけを返す
  const [error, submit, joining] = useActionState(
    async (_previous: string | null, input: { nickname: string; teamId: string | null }): Promise<string | null> => {
      try {
        const result = await join({ data: { code, ...input } });
        if (!("error" in result)) {
          await onJoined(result.pass);
          return null;
        }
        // 断られたのは、のぞいたときから様子が変わったため。チームと局面を取り直す
        await onRefresh();
        return JOIN_ERROR[result.error];
      } catch {
        return "つながりませんでした。もう一度押してください";
      }
    },
    null,
  );
  const ready = v.is(NicknameSchema, nickname) && choice !== null;
  return (
    <Form
      className="join-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!ready || joining) return;
        // iPhone は最初のタップまで音が出ないので、参加のタップで音を有効にする
        unlockAudio();
        startTransition(() => submit({ nickname, teamId: teamIdOf(choice) }));
      }}
    >
      <NicknameField value={nickname} onChange={setNickname} placeholder="例: たろう" />
      <RadioGroup className="picker" value={choice} onChange={setChosen} isRequired>
        <Label>チームを選ぶ</Label>
        {room.teams.map((team, index) => (
          <TeamRadio key={team.id} team={team} color={index}>
            <small>{team.memberCount}人</small>
          </TeamRadio>
        ))}
        <NoTeamRadio />
      </RadioGroup>
      {/* 押し直したら、返事が届くまで前のわけは消しておく（同じわけで断られても、出し直して読み上げる） */}
      {error && !joining && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <Button type="submit" className="button primary big" isDisabled={!ready} isPending={joining}>
        {joining ? "参加しています…" : "参加する"}
      </Button>
    </Form>
  );
}
