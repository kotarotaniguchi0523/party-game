import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useState } from "react";
import { clearPass, loadPass } from "../client/pass";
import { JoinForm } from "../components/JoinForm";
import { Room } from "../components/Room";

// ゲームの画面は端末だけで描く（PixiJS と WebSocket は端末でしか動かない）
export const Route = createFileRoute("/room/$code")({
  ssr: false,
  component: RoomPage,
});

function RoomPage() {
  const { code } = Route.useParams();
  // 別の部屋番号へ移ったら作り直して、参加証とルームののぞき直しを部屋番号から出し直す
  return <RoomScreen key={code} code={code} />;
}

function RoomScreen({ code }: { code: string }) {
  const [pass, setPass] = useState(() => loadPass(code));
  // 参加証が断られたら消して、参加の画面（ゲームが始まっていれば、参加できない知らせ）に戻す
  const refuse = useCallback(() => {
    clearPass(code);
    setPass(null);
  }, [code]);
  return pass ? <Room key={pass.token} pass={pass} onRefused={refuse} /> : <JoinForm code={code} onJoined={setPass} />;
}
