import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useAtom } from "jotai/react";
import { useActionState, useEffect, useId } from "react";
import { Button, Form } from "react-aria-components";
import * as v from "valibot";
import { chosenInForm } from "../client/chosen-settings";
import { keepFields } from "../client/form-action";
import { RoomCodeParamSchema } from "../client/room-url";
import { ButtonLink } from "../components/ButtonLink";
import * as atoms from "../client/device-atoms";
import { SettingsFields } from "../components/SettingsFields";
import { SpokenReason } from "../components/SoftButton";
import { createRoom } from "../server/rooms.functions";
import { SITE_TITLE } from "./__root";

export const Route = createFileRoute("/new")({
  head: () => ({ meta: [{ title: `ゲーム設定 | ${SITE_TITLE}` }] }),
  component: NewRoom,
});

/** S2 ゲーム設定。3つだけ選んでルームを作り、そのルームへ進む。 */
function NewRoom() {
  const createOnServer = useServerFn(createRoom);
  const navigate = useNavigate();
  const router = useRouter();
  useEffect(() => {
    void router.loadRouteChunk(router.routesByPath["/room/$code"])?.catch(() => null);
  }, [router]);
  const [settings, setSettings] = useAtom(atoms.newRoomSettings);
  // ルームを作る Action。ルームを作ってから、そのルームの画面が出るまで `creating` で待たせ、作れなかったら知らせる
  const [error, create, creating] = useActionState(
    async (_previous: string | null, form: FormData): Promise<string | null> => {
      try {
        const { code } = await createOnServer({ data: chosenInForm(form, settings) });
        await navigate({ to: "/room/$code", params: { code: v.parse(RoomCodeParamSchema, code) } });
        return null;
      } catch {
        return "ルームを作れませんでした。もう一度押してください";
      }
    },
    null,
  );
  const creatingWhy = useId();
  return (
    <main className="page">
      <h1 className="page-title">ゲーム設定</h1>
      <Form className="page-form" action={create} ref={keepFields}>
        <SettingsFields
          value={settings}
          onChange={(change) => setSettings((now) => ({ ...now, ...change }))}
          isReadOnly={creating}
          aria-describedby={creating ? creatingWhy : undefined}
        />
        {creating && <SpokenReason id={creatingWhy}>ルームを作っているあいだは変えられません</SpokenReason>}
        <p className="page-note">設定はロビーでも司会者モードから変えられます。歌手はゲームの中で選びます。</p>
        {/* 押し直したら、返事が届くまで前のわけは消しておく */}
        {error && !creating && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="page-actions">
          <ButtonLink to="/" className="button plain">
            戻る
          </ButtonLink>
          {/* ルームを作ってから、そのルームの画面が出るまで押せない */}
          <Button type="submit" className="button primary big" isPending={creating}>
            {creating ? "作っています…" : "ルームを作る"}
          </Button>
        </div>
      </Form>
    </main>
  );
}
