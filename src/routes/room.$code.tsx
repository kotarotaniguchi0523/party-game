import { createFileRoute } from "@tanstack/react-router";

// ゲームの画面は端末だけで描く（PixiJS と WebSocket は端末でしか動かない）
export const Route = createFileRoute("/room/$code")({
  ssr: false,
  component: RoomPage,
});

function RoomPage() {
  const { code } = Route.useParams();
  return (
    <main>
      <h1>ルーム {code}</h1>
      <p>準備中です。</p>
    </main>
  );
}
