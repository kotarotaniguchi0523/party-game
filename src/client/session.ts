/**
 * 参加証でルームにつなぐ。PartySocket、画面の表示の切り替え（document）、ネットワークの戻り（online）、ping の間隔を
 * room-link.ts につなぐだけで、判断はそちらにある。ブラウザの中でだけ動く（Node のテストは room-link.ts を確かめる）。
 */
import type { Store } from "./store";
import { PartySocket } from "partysocket";
import type { Pass } from "../shared/protocol";
import * as atoms from "./atoms";
import { flyBack } from "./effects/flight";
import { linkRoom } from "./room-link";
import { addTransitionType, startTransition } from "react";
import { prefersReducedMotion } from "./dom";
import { reportProblem } from "./reporter";
import { unlockAudio } from "./effects/sound";
import type { StageChange } from "./transition";

/** 画面が出ているあいだ、これごとに ping を送ってつながっているかを確かめる。 */
const PING_MS = 15_000;

/**
 * `update`（局面を store に入れる）を、`change` が付いていれば画面の切り替え（React の Transition）にして流す。
 * 画面を隠しているあいだと、動きを減らす設定のときは、そのまま入れる。Transition は急ぎの更新（タップ、残り時間）を待たせない。
 */
function showChange(change: StageChange | null, update: () => void): void {
  if (change === null || document.visibilityState !== "visible" || prefersReducedMotion()) {
    update();
    return;
  }
  startTransition(() => {
    addTransitionType(change);
    update();
  });
}

/** 参加証でルームにつなぎ、届いたものを `store` に入れる。つないでいるあいだはタップで音を出せるようにする。返す関数で切る。 */
export function openRoom(pass: Pass, store: Store): () => void {
  const socket = new PartySocket({
    host: location.host,
    party: "room",
    room: pass.code,
    query: { memberId: pass.memberId, token: pass.token },
    // 切れている間の操作はためない。つなぎ直したら、届いた局面に合わせる
    maxEnqueuedMessages: 0,
    minReconnectionDelay: 250 + Math.random() * 250,
    reconnectionDelayGrowFactor: 2,
  });
  const link = linkRoom(
    pass.memberId,
    {
      socket,
      after: (ms, fire) => {
        const id = setTimeout(fire, ms);
        return () => clearTimeout(id);
      },
      clock: () => performance.now(),
      show: showChange,
      report: reportProblem,
      frame: (fire) => {
        requestAnimationFrame(fire);
      },
    },
    store,
  );

  const onVisibility = () => {
    if (document.visibilityState === "hidden") link.hidden(Date.now());
    else link.shown(Date.now());
  };
  document.addEventListener("visibilitychange", onVisibility);
  addEventListener("online", link.online);
  // 待つものがなくても、見ているあいだはときどき確かめる。サーバーは休止から起きずに pong を返す
  const beat = setInterval(() => {
    if (socket.readyState === WebSocket.OPEN && document.visibilityState === "visible") link.beat();
  }, PING_MS);

  // 取り消しが確定したチップ、却下されたチップと、つなぎ直しで届いていなかったチップは、カードから手元へ飛ばして戻す。
  // 1回だけの知らせなので、受けたらすぐ空にする（局面がまた届いても繰り返さない）。飛ばすのは、カードの山から
  // そのチップを外して描いたあとのコマ（外したあとの山の、次のチップの場所から飛ばす）
  let returning = 0;
  const unreturn = link.store.sub(atoms.returned, () => {
    const chips = link.store.get(atoms.returned);
    if (chips.length === 0) return;
    link.store.set(atoms.returned, []);
    returning = requestAnimationFrame(() => {
      for (const chip of chips) flyBack(chip);
    });
  });

  const received = (event: MessageEvent) => link.received(String(event.data));
  const closed = (event: CloseEvent) => link.closed(event.code);
  socket.addEventListener("open", link.opened);
  socket.addEventListener("message", received);
  socket.addEventListener("close", closed);
  // 再読み込みで参加ボタンを通らなかった端末も、タップで音を出せるようにする。
  // 画面のロックやほかのアプリから戻ると音が止まる（iPhone は interrupted）ので、一度きりにせずタップのたびに確かめる。
  // タッチの pointerdown は「ユーザーの操作」に数えられないので、click で受ける
  addEventListener("click", unlockAudio);

  return () => {
    removeEventListener("click", unlockAudio);
    document.removeEventListener("visibilitychange", onVisibility);
    removeEventListener("online", link.online);
    clearInterval(beat);
    unreturn();
    cancelAnimationFrame(returning);
    link.stop();
    // 閉じた知らせを store に入れない（同じ store でつなぎ直すとき、前のつながりの close で状態を変えない）
    socket.removeEventListener("open", link.opened);
    socket.removeEventListener("message", received);
    socket.removeEventListener("close", closed);
    socket.close();
  };
}
