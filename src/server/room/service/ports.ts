/**
 * サービス（room-service.ts）が使う外のもの。本番は Durable Object（infra/do.server.ts）が、テストは偽物（test/fakes.ts）が渡す。
 * どれも何を決めるかは持たず、言われたとおりに読み書きし、送るだけ。
 */
import type { Dataset } from "../../../shared/dataset";
import type { Log, LogOrigin } from "../../log.server";
import type { Stored, StoredData } from "./stored";

/** ルームの保存先（DO の SQLite）。書けなければ投げる（無料枠を使い切ったときなど）。 */
export type RoomStore = {
  /** 置いてある局面（`room`）とデータ（`data`）。なければ undefined。形は確かめていない（サービスが確かめる）。 */
  read: () => { room: unknown; data: unknown };
  /** 局面を書く。 */
  write: (room: Stored) => void;
  /** 作ったルームのデータと局面を、1つのトランザクションで書く。 */
  create: (data: StoredData, room: Stored) => void;
  /** 保存を全部消す（入れてあるアラームも消える）。消し終わると、この Durable Object はなくなる。 */
  clear: () => Promise<void>;
};

/** アラーム（締め切りと、保存を消す時刻）。入れられなければ投げる。入れ直すと、前のものは置き換わる。 */
export type Alarm = { set: (at: number) => Promise<void> };

/** 接続に持たせる参加証（メッセージのたびに確かめる）と、メッセージの残りの枠（flood.ts）。休止しても接続に残る。 */
export type Who = { memberId: string; token: string; allowance: number; at: number };

/** つないでいる端末1台。 */
export type Peer = {
  /** 持たせた参加証。確かめる前は null。 */
  readonly who: Who | null;
  remember: (who: Who) => void;
  /** まだ開いているか。 */
  readonly open: boolean;
  send: (text: string) => void;
  close: (code: number, reason: string) => void;
};

/** このルームにつないでいる端末の全部。 */
export type Outbox = { broadcast: (text: string) => void; peers: () => Iterable<Peer> };

/** いま Worker に入っているデータセットとその版。 */
export type DatasetSource = { version: string; datasets: readonly Dataset[] };

export type RoomPorts = {
  /** 部屋番号。 */
  code: string;
  store: RoomStore;
  alarm: Alarm;
  outbox: Outbox;
  current: DatasetSource;
  now: () => number;
  newId: () => string;
  /** その行を書かせたもの（`origin`）を付けたロガー。どの行にも部屋番号を付ける。 */
  log: (origin: LogOrigin) => Log;
};
