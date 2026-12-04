import { Provider, useAtomValue } from "jotai/react";
import { useEffect, useState } from "react";
import { Button } from "react-aria-components";
import * as atoms from "../client/atoms";
import { unlockAudio } from "../client/effects/sound";
import { openRoom } from "../client/session";
import type { Pass } from "../shared/protocol";
import { Board } from "./Board";
import { ConfirmDialog } from "./ConfirmDialog";
import { FinalResult } from "./FinalResult";
import { Lobby } from "./Lobby";
import { Notice } from "./Notice";
import { RoundResult } from "./RoundResult";
import { TopBar } from "./TopBar";

type Store = ReturnType<typeof openRoom>["store"];

/** 参加証でルームにつなぎ、このルーム用の store を配る。断られたら `onRefused` で参加の画面に戻す。 */
export function Room({ pass, onRefused }: { pass: Pass; onRefused: () => void }) {
  const [store, setStore] = useState<Store | null>(null);
  useEffect(() => {
    const room = openRoom(pass);
    const unsubscribe = room.store.sub(atoms.connection, () => {
      if (room.store.get(atoms.connection) === "refused") onRefused();
    });
    setStore(room.store);
    // 再読み込みで参加ボタンを通らなかった端末も、最初のタップで音を出せるようにする。
    // タッチの pointerdown は「ユーザーの操作」に数えられないので、click で受ける
    addEventListener("click", unlockAudio, { once: true });
    return () => {
      unsubscribe();
      room.close();
      removeEventListener("click", unlockAudio);
    };
  }, [pass, onRefused]);
  if (!store) return <Connecting />;
  return (
    <Provider store={store}>
      <Game />
    </Provider>
  );
}

function Connecting() {
  return <p className="connecting">つないでいます…</p>;
}

/** 局面から画面を決める（設計の 6.6）。上の帯と知らせはどの画面にも出す。 */
function Game() {
  const screen = useAtomValue(atoms.screen);
  const connection = useAtomValue(atoms.connection);
  const stale = useAtomValue(atoms.dataStale);
  if (!screen) return <Connecting />;
  return (
    <div className="app" data-screen={screen}>
      <div className="top">
        <TopBar />
        {connection === "reconnecting" && (
          <p className="banner warn" role="status">
            つなぎ直しています
          </p>
        )}
        {stale && (
          <div className="banner info" role="status">
            新しい版のデータがあります。読み込み直してください
            <Button className="button small plain" onPress={() => location.reload()}>
              読み込み直す
            </Button>
          </div>
        )}
      </div>
      <Notice />
      {screen === "lobby" ? (
        <Lobby />
      ) : screen === "board" ? (
        <Board />
      ) : screen === "roundResult" ? (
        <RoundResult />
      ) : (
        <FinalResult />
      )}
      <ConfirmDialog />
    </div>
  );
}
