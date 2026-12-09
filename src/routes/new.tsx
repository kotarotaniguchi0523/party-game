import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useLayoutEffect, useRef, useState, useTransition } from "react";
import { Button } from "react-aria-components";
import * as v from "valibot";
import { RoomCodeParamSchema } from "../client/room-url";
import { ButtonLink } from "../components/ButtonLink";
import { chosenIn } from "../components/chosen-settings";
import { SettingsFields } from "../components/SettingsFields";
import { SpokenReason } from "../components/SoftButton";
import { createRoom } from "../server/rooms.functions";
import { DEFAULT_SETTINGS } from "../shared/rules";
import { SITE_TITLE } from "./__root";

export const Route = createFileRoute("/new")({
  head: () => ({ meta: [{ title: `ゲーム設定 | ${SITE_TITLE}` }] }),
  component: NewRoom,
});

/** S2 ゲーム設定。3つだけ選んでルームを作り、そのルームへ進む。 */
function NewRoom() {
  const create = useServerFn(createRoom);
  const navigate = useNavigate();
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [creating, startCreating] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const main = useRef<HTMLElement>(null);
  const creatingWhy = useId();
  // 動き出す前（事前生成した HTML のうち）に押した札は、ブラウザが札に印を付けるだけで settings には入らない
  // （見た目は初めの札のまま、印だけが押した札に付く）。動き出したときに印を拾い、押したのと同じに扱う。
  // 札（radio）は描き直すたびに React が印を value に戻すので、動き出した描画のすぐあと（ほかの描き直しの前）に拾う
  useLayoutEffect(() => {
    const root = main.current;
    if (root) setSettings((now) => chosenIn(root, now));
  }, []);
  return (
    <main ref={main} className="page">
      <h1 className="page-title">ゲーム設定</h1>
      <SettingsFields
        value={settings}
        onChange={(change) => setSettings((now) => ({ ...now, ...change }))}
        isReadOnly={creating}
        aria-describedby={creating ? creatingWhy : undefined}
      />
      {creating && <SpokenReason id={creatingWhy}>ルームを作っているあいだは変えられません</SpokenReason>}
      <p className="page-note">設定はロビーでも司会者モードから変えられます。歌手はゲームの中で選びます。</p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="page-actions">
        <ButtonLink to="/" className="button plain">
          戻る
        </ButtonLink>
        {/* ルームを作ってから、そのルームの画面が出るまで押せない */}
        <Button
          className="button primary big"
          isPending={creating}
          onPress={() =>
            startCreating(async () => {
              setError(null);
              try {
                const { code } = await create({ data: settings });
                await navigate({ to: "/room/$code", params: { code: v.parse(RoomCodeParamSchema, code) } });
              } catch {
                setError("ルームを作れませんでした。もう一度押してください");
              }
            })
          }
        >
          {creating ? "作っています…" : "ルームを作る"}
        </Button>
      </div>
    </main>
  );
}
