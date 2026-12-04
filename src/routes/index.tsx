import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { createRoom } from "../server/rooms";

// ルートはビルド時に事前生成する（tanstackStart の prerender）
export const Route = createFileRoute("/")({
  component: Home,
});

function Home() {
  const create = useServerFn(createRoom);
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <main>
      <h1>party-game</h1>
      <p>準備中です。</p>
      <button
        type="button"
        onClick={async () => {
          setError(null);
          try {
            setCode((await create({ data: {} })).code);
          } catch {
            setError("ルームを作れませんでした");
          }
        }}
      >
        ルームを作る
      </button>
      {code && (
        <p data-testid="room-code">
          部屋番号{" "}
          <Link to="/room/$code" params={{ code }}>
            {code}
          </Link>
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
