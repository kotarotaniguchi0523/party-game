import { useServerFn } from "@tanstack/react-start";
import { useAtom } from "jotai/react";
import { useActionState, useTransition } from "react";
import type { JSX, ReactNode } from "react";
import { Button, Form, Label, RadioGroup } from "react-aria-components";
import * as v from "valibot";
import * as atoms from "../client/device-atoms";
import { unlockAudio } from "../client/effects/sound";
import { sendOnce, SENT } from "../client/form-action";
import type { JoinRoomResult, Pass, RoomPeek } from "../shared/protocol";
import { NicknameSchema } from "../shared/rules";
import { joinRoom } from "../server/rooms.functions";
import { ButtonLink } from "./ButtonLink";
import { NicknameField, NoTeamRadio, TeamRadio } from "./MemberFields";
import { NICKNAME_FIELD, NO_TEAM, TEAM_FIELD, teamIdOf } from "./team";

/** form を空に戻す知らせ（reset）を、欄が受けるより先に止める。 */
const keepEntry = (event: Event) => event.preventDefault();
/** form に付けて、空に戻さないようにする（外したら戻す）。 */
const keepFields = (form: HTMLFormElement | null) => {
  form?.addEventListener("reset", keepEntry, { capture: true });
  return () => form?.removeEventListener("reset", keepEntry, { capture: true });
};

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

/** 送る前に確かめる形。チームは選んだチームの ID か NO_TEAM。 */
const EntrySchema = v.object({ nickname: NicknameSchema, choice: v.string() });

/**
 * 参加の form。打っているあいだの値は atom（atoms.joinNickname、atoms.joinChoice）に置いてボタンを押せるかを決め、
 * 送るときは form の action が FormData から読む。返事を待つ印と断られたわけは useActionState が持つ。
 */
function Fields({ code, room, onJoined, onRefresh }: Props) {
  const join = useServerFn(joinRoom);
  const [nickname, setNickname] = useAtom(atoms.joinNickname);
  // 選んだチームの ID か NO_TEAM（どのチームにも入らない）。まだ選んでいなければ null
  const [chosen, setChosen] = useAtom(atoms.joinChoice);
  // 選んだあとに司会者がそのチームを減らしていたら（のぞき直して消えていたら）、選び直してもらう
  const choice = chosen === NO_TEAM || room.teams.some((team) => team.id === chosen) ? chosen : null;
  // 参加の Action。ルームの画面に切り替わるまで（断られたら、のぞき直すまで）`joining` で待たせ、断られたわけを返す
  const [error, submit, joining] = useActionState(
    sendOnce(async (previous: string | null, form: FormData): Promise<string | null | typeof SENT> => {
      // iPhone は最初のタップまで音が出ないので、参加のタップで音を有効にする
      unlockAudio();
      const entry = v.safeParse(EntrySchema, { nickname: form.get(NICKNAME_FIELD), choice: form.get(TEAM_FIELD) });
      if (!entry.success) return previous;
      try {
        const result = await join({
          data: { code, nickname: entry.output.nickname, teamId: teamIdOf(entry.output.choice) },
        });
        if (!("error" in result)) {
          await onJoined(result.pass);
          return SENT;
        }
        // 断られたのは、のぞいたときから様子が変わったため。チームと局面を取り直す
        await onRefresh();
        return JOIN_ERROR[result.error];
      } catch {
        return "つながりませんでした。もう一度押してください";
      }
    }),
    null,
  );
  const ready = v.is(NicknameSchema, nickname) && choice !== null;
  return (
    <Form
      className="join-form"
      action={submit}
      // React は action のあとで form を空に戻すが、断られたら打ったニックネームと選んだチームを残して選び直してもらう
      // （React Aria の欄は、空に戻す知らせを先に止めれば戻さない）
      ref={keepFields}
    >
      <NicknameField value={nickname} onChange={setNickname} placeholder="例: たろう" />
      <RadioGroup className="picker" name={TEAM_FIELD} value={choice} onChange={setChosen} isRequired>
        <Label>チームを選ぶ</Label>
        {room.teams.map((team, index) => (
          <TeamRadio key={team.id} team={team} color={index}>
            <small>{team.memberCount}人</small>
          </TeamRadio>
        ))}
        <NoTeamRadio />
      </RadioGroup>
      {/* 押し直したら、返事が届くまで前のわけは消しておく（同じわけで断られても、出し直して読み上げる） */}
      {typeof error === "string" && !joining && (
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
