import { createStore } from "jotai/vanilla";
import * as atoms from "../src/client/atoms";
import { withoutAnswers, type Dataset } from "../src/shared/dataset";
import type { Bet, ClientMessage, RoomView, ServerMessage } from "../src/shared/protocol";
import { DEFAULT_SETTINGS } from "../src/shared/rules";

// 端末の状態（src/client/atoms.ts）のテストで使う、ルームの画面の store。サーバーの代わりにメッセージを受け、送ったメッセージを記録する

/** 歌手A。曲1は盤面が夏と涙だけ、曲2と曲3は盤面がワード表全体。いちばん高いオッズは自転車。 */
const dataset: Dataset = {
  schemaVersion: 1,
  artist: { id: "a", name: "歌手A" },
  words: [
    { id: "w1", text: "夏", odds: 2 },
    { id: "w2", text: "涙", odds: 3.5 },
    { id: "w3", text: "自転車", odds: 14 },
  ],
  songs: [
    { id: "s1", title: "曲1", answers: ["w1"], board: ["w1", "w2"] },
    { id: "s2", title: "曲2", answers: ["w3"] },
    { id: "s3", title: "曲3", answers: ["w1", "w3"] },
  ],
};

/** 曲1の受付中。m1（たろう）は t1、m2（はなこ）は t2。 */
export const bettingView: RoomView = {
  code: "1234",
  version: 3,
  phase: "betting",
  settings: DEFAULT_SETTINGS,
  teams: [
    { id: "t1", name: "チーム1", coins: 1000 },
    { id: "t2", name: "チーム2", coins: 1000 },
  ],
  members: [
    { id: "m1", nickname: "たろう", teamId: "t1" },
    { id: "m2", nickname: "はなこ", teamId: "t2" },
  ],
  artistId: "a",
  songId: "s1",
  played: 0,
  playedSongIds: [],
  deadline: Date.now() + 60_000,
  bets: [],
  answers: null,
  final: null,
  demo: null,
};

/** メンバーのチップ1枚。m1 は t1、ほかは t2 のチップ。 */
export const chip = (opId: string, memberId: string, wordId: string, amount: number): Bet => ({
  opId,
  memberId,
  teamId: memberId === "m1" ? "t1" : "t2",
  wordId,
  amount,
});

/** 端末が送ったチップの操作番号。 */
export const opIdOf = (message: ClientMessage | undefined) =>
  (message as Extract<ClientMessage, { opId: string }>).opId;

/** `myId` の端末で、データセットと最初の局面を受けた store。`view` が null なら局面はまだ届いていない。 */
export function roomStore(view: RoomView | null = bettingView, myId = "m1") {
  const store = createStore();
  const sent: ClientMessage[] = [];
  store.set(atoms.myId, myId);
  store.set(atoms.outbox, { post: (message) => void sent.push(message) });
  const receive = (message: ServerMessage) => store.set(atoms.receive, message);
  receive({ type: "room.data", datasets: [withoutAnswers(dataset)] });
  /** つながったまま局面を受ける。`serverNow` はサーバーの時計。 */
  const snapshot = (next: RoomView, serverNow = Date.now()) =>
    receive({ type: "room.snapshot", serverNow, view: next });
  /** 切れてつなぎ直し、最初の局面を受ける。 */
  const reconnect = (next: RoomView) => {
    store.set(atoms.connection, "reconnecting");
    snapshot(next);
  };
  if (view) snapshot(view);
  return { store, sent, receive, snapshot, reconnect };
}
