import { createFileRoute, Link, notFound, useRouter } from "@tanstack/react-router";
import { useCallback, type ReactNode } from "react";
import { Button } from "react-aria-components";
import * as v from "valibot";
import { clearPass, loadPass, savePass } from "../client/pass";
import { JoinForm, Stop } from "../components/JoinForm";
import { Room } from "../components/Room";
import { peekRoom } from "../server/rooms.functions";
import type { Pass } from "../shared/protocol";
import { RoomCodeSchema } from "../shared/rules";
import { SITE_TITLE } from "./__root";

// ゲームの画面は端末だけで描く（PixiJS と WebSocket は端末でしか動かない）。loader も端末だけで動き、localStorage を読める
export const Route = createFileRoute("/room/$code")({
  ssr: false,
  // 参加証があればそれでつなぐ。なければルームをのぞいて、参加の画面にチームを出す
  loader: async ({ params: { code } }) => {
    if (!v.is(RoomCodeSchema, code)) throw notFound();
    const pass = loadPass(code);
    if (pass) return { pass, room: null };
    const room = await peekRoom({ data: { code } });
    // 閉じたルームはもうロビーに戻らないので、ないルームと同じに扱う。終わったルームは「もう一度遊ぶ」でロビーに戻れる
    if (room.phase === "closed") throw notFound();
    return { pass: null, room };
  },
  // 別の部屋番号へ移ったら作り直して、参加の画面の入力を持ち越さない
  remountDeps: ({ params }) => params,
  head: ({ params }) => ({ meta: [{ title: `部屋 ${params.code} | ${SITE_TITLE}` }] }),
  pendingComponent: () => (
    <Entrance>
      <p className="page-note">ルームを確かめています…</p>
    </Entrance>
  ),
  errorComponent: RoomError,
  notFoundComponent: () => (
    <Entrance>
      <Stop text="ルームが見つかりません">
        <Link to="/" className="button plain">
          トップへ戻る
        </Link>
      </Stop>
    </Entrance>
  ),
  component: RoomPage,
});

function RoomPage() {
  const { code } = Route.useParams();
  const { pass, room } = Route.useLoaderData();
  const router = useRouter();
  // 参加証を置くか消すかしてから loader を流し直し、ルームの画面と参加の画面を切り替える
  const joined = (pass: Pass) => {
    savePass(pass);
    void router.invalidate();
  };
  // 参加証が断られたら消して、参加の画面（ゲームが始まっていれば、参加できない知らせ）に戻す
  const refuse = useCallback(() => {
    clearPass(code);
    void router.invalidate();
  }, [code, router]);
  if (pass) return <Room key={pass.token} pass={pass} onRefused={refuse} />;
  return (
    <Entrance>
      <JoinForm code={code} room={room} onJoined={joined} onRefresh={() => router.invalidate()} />
    </Entrance>
  );
}

/** 参加の画面の枠。部屋番号を大きく出す。 */
function Entrance({ children }: { children: ReactNode }) {
  const { code } = Route.useParams();
  return (
    <main className="page">
      <p className="page-kicker">部屋番号</p>
      <h1 className="page-code">{code}</h1>
      {children}
    </main>
  );
}

function RoomError() {
  const router = useRouter();
  return (
    <Entrance>
      <Stop text="つながりませんでした">
        <Button className="button plain" onPress={() => router.invalidate()}>
          もう一度確かめる
        </Button>
        <Link to="/" className="button plain">
          トップへ戻る
        </Link>
      </Stop>
    </Entrance>
  );
}
