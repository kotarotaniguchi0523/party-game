import { createFileRoute, notFound, useRouter } from "@tanstack/react-router";
import type { ErrorComponentProps } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { clearPass, loadPass, savePass } from "../client/pass";
import { useReportedError } from "../client/hooks";
import { parseRoomParams, RoomSearchSchema } from "../client/room-url";
import { JoinForm } from "../components/JoinForm";
import { HomeLink, Retry, Stop } from "../components/Stop";
import { Room } from "../components/Room";
import { peekRoom } from "../server/rooms.functions";
import type { Pass } from "../shared/protocol";
import { SITE_TITLE } from "./__root";

const CHIP_IMAGE_URLS = Object.values(
  import.meta.glob<string>("../assets/chip-*.webp", { eager: true, query: "?url", import: "default" }),
).filter((url) => !url.startsWith("data:"));

// ゲームの画面は端末だけで描く（PixiJS と WebSocket は端末でしか動かない）。loader も端末だけで動き、localStorage を読める
export const Route = createFileRoute("/room/$code")({
  // 4桁の数字でない部屋番号は、loader を流さずにこの経路の「見つかりません」にする
  params: { parse: parseRoomParams },
  validateSearch: RoomSearchSchema,
  ssr: false,
  // 参加証があればそれでつなぐ。なければルームをのぞいて、参加の画面にチームを出す。
  // 読むだけなので、トップの入力で先に流しておける（preloadRoute）
  loader: async ({ params: { code } }) => {
    const pass = loadPass(code);
    if (pass) return { pass, room: null };
    const room = await peekRoom({ data: { code } });
    // 閉じたルームはもうロビーに戻らないので、ないルームと同じに扱う。終わったルームは「もう一度遊ぶ」でロビーに戻れる
    if (room.phase === "closed") throw notFound();
    return { pass: null, room };
  },
  head: ({ params }) => ({
    meta: [{ title: `部屋 ${params.code} | ${SITE_TITLE}` }],
    links: CHIP_IMAGE_URLS.map((href) => ({ rel: "preload", as: "image", href })),
  }),
  // 別の部屋番号へ移ったら作り直して、参加の画面の入力を持ち越さない
  remountDeps: ({ params }) => params,
  pendingComponent: () => (
    <Entrance>
      <p className="page-note">ルームを確かめています…</p>
    </Entrance>
  ),
  errorComponent: RoomError,
  notFoundComponent: () => (
    <Entrance>
      <Stop text="ルームが見つかりません">
        <HomeLink />
      </Stop>
    </Entrance>
  ),
  component: RoomPage,
});

function RoomPage() {
  const { code } = Route.useParams();
  const { pass, room } = Route.useLoaderData();
  const perf = Route.useSearch({ select: (search) => search.perf === 1 });
  const router = useRouter();
  // 参加証を置くか消すかしてから loader を流し直し、ルームの画面と参加の画面を切り替える
  const joined = async (next: Pass) => {
    savePass(next);
    return router.invalidate();
  };
  // 参加証が断られたら消して、参加の画面（ゲームが始まっていれば、参加できない知らせ）に戻す
  const refuse = () => {
    clearPass(code);
    void router.invalidate();
  };
  if (pass) return <Room key={pass.token} pass={pass} perf={perf} onRefused={refuse} />;
  return (
    <Entrance>
      <JoinForm code={code} room={room} onJoined={joined} onRefresh={async () => router.invalidate()} />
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

/** ルームをのぞけなかった（loader が投げた）か、画面が投げた。サーバーへ知らせる */
function RoomError({ error }: ErrorComponentProps) {
  useReportedError(error);
  const router = useRouter();
  return (
    <Entrance>
      <Stop text="つながりませんでした">
        <Retry onRetry={async () => router.invalidate()}>もう一度確かめる</Retry>
        <HomeLink />
      </Stop>
    </Entrance>
  );
}
