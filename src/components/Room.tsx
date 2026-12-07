import { Provider, useAtomValue } from "jotai/react";
import { useEffect, useEffectEvent, useState, ViewTransition } from "react";
import type { ComponentType, JSX } from "react";
import { Button } from "react-aria-components";
import * as atoms from "../client/atoms";
import { unlockAudio } from "../client/effects/sound";
import { openRoom } from "../client/session";
import type { Pass } from "../shared/protocol";
import { Board } from "./Board";
import { ConfirmDialog } from "./ConfirmDialog";
import { FinalResult } from "./FinalResult";
import { Stop } from "./JoinForm";
import { Lobby } from "./Lobby";
import { Notice } from "./Notice";
import { RoundResult } from "./RoundResult";
import { TopBar } from "./TopBar";

type Store = ReturnType<typeof openRoom>["store"];

/**
 * 参加証でルームにつなぎ、このルーム用の store を配る。断られたら `onRefused` で参加の画面に戻す。
 * `perf` は URL の `?perf=1`（経路の search）で、計測の表示を出す。
 */
export function Room({ pass, perf, onRefused }: { pass: Pass; perf: boolean; onRefused: () => void }): JSX.Element {
  const [store, setStore] = useState<Store | null>(null);
  // 親が描き直しても、つなぎ直さない
  const refused = useEffectEvent(onRefused);
  useEffect(() => {
    const room = openRoom(pass);
    const unsubscribe = room.store.sub(atoms.connection, () => {
      if (room.store.get(atoms.connection) === "refused") refused();
    });
    // つなぐ（WebSocket を開く）のは描画の外でしかできない。開いたルームの store を、開いたあとで描画に渡す
    // oxlint-disable-next-line react/set-state-in-effect
    setStore(room.store);
    // 再読み込みで参加ボタンを通らなかった端末も、タップで音を出せるようにする。
    // 画面のロックやほかのアプリから戻ると音が止まる（iPhone は interrupted）ので、一度きりにせずタップのたびに確かめる。
    // タッチの pointerdown は「ユーザーの操作」に数えられないので、click で受ける
    addEventListener("click", unlockAudio);
    return () => {
      unsubscribe();
      room.close();
      removeEventListener("click", unlockAudio);
    };
  }, [pass]);
  // ?perf=1 のときだけ、計測の表示を読み込む
  useEffect(() => {
    if (!perf) return;
    let stop: (() => void) | undefined;
    // 読み込みが済む前に画面を離れたら、計測を始めない
    let mounted = true;
    void import("../client/perf").then(({ startPerf }) => {
      if (mounted) stop = startPerf();
    });
    return () => {
      mounted = false;
      stop?.();
    };
  }, [perf]);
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

function Unreachable() {
  return (
    <Stop text="ルームにつながりませんでした。電波のよいところで、もう一度試してください">
      <Button className="button plain" onPress={() => location.reload()}>
        もう一度つなぐ
      </Button>
    </Stop>
  );
}

/** 画面の種類（atoms.screen）ごとに出すもの。 */
const SCREENS: Record<atoms.Screen, ComponentType> = {
  lobby: Lobby,
  board: Board,
  roundResult: RoundResult,
  final: FinalResult,
};

/** 局面から画面を決める（設計の 6.6）。上の帯と知らせはどの画面にも出す。 */
function Game() {
  const screen = useAtomValue(atoms.screen);
  const connection = useAtomValue(atoms.connection);
  if (connection === "unreachable") return <Unreachable />;
  if (!screen) return <Connecting />;
  const Screen = SCREENS[screen];
  // 局面が変わったときの切り替え（client/transition.ts）。上の帯は名前を付けて動かさず、画面は種類に応じて入れ替える
  return (
    <div className="app">
      <ViewTransition name="topbar">
        <div className="top">
          <TopBar />
          {connection === "reconnecting" && (
            <p className="banner warn" role="status">
              つなぎ直しています
            </p>
          )}
        </div>
      </ViewTransition>
      <Notice />
      <ViewTransition key={screen} default="stage">
        <Screen />
      </ViewTransition>
      <ConfirmDialog />
    </div>
  );
}
