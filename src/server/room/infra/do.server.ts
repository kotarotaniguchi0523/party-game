/**
 * サービスの外のもの（service/ports.ts）を、Durable Object の本物でつくる: SQLite の保存先（KV）、アラーム、
 * WebSocket の接続（PartyServer）、時計、ID、ログ。言われたとおりに読み書きし、送るだけで、何も決めない。
 * workerd の中でしか動かないので、ミューテーションテストから外し（mutator.config.json）、test/worker/party.test.ts で確かめる。
 */
import type { Connection } from "partyserver";
import { makeLog } from "../../log.server";
import type { DatasetSource, Peer, RoomPorts, Who } from "../service/ports";
import type { Stored, StoredData } from "../service/stored";

/** PartyServer の接続を、サービスが送る相手にする。参加証は接続の state に持たせる（休止しても残る）。 */
export const peerOf = (connection: Connection<Who>): Peer => ({
  get who() {
    return connection.state;
  },
  remember: (who) => {
    connection.setState(who);
  },
  get open() {
    return connection.readyState === WebSocket.OPEN;
  },
  send: (text) => {
    connection.send(text);
  },
  close: (code, reason) => {
    connection.close(code, reason);
  },
});

/** Durable Object のうち、外のものをつくるのに使うところ。 */
type Host = {
  name: string;
  env: Env;
  ctx: DurableObjectState;
  broadcast: (text: string) => void;
  connections: () => Iterable<Connection<Who>>;
};

export function portsOf(host: Host, current: DatasetSource): RoomPorts {
  // 保存先は書くたびに ctx.storage.kv からたどる（テストは storage.kv.put を差し替えて、書いた回数を数える）
  const { ctx } = host;
  return {
    code: host.name,
    store: {
      read: () => ({ room: ctx.storage.kv.get("room"), data: ctx.storage.kv.get("data") }),
      write: (room) => {
        ctx.storage.kv.put<Stored>("room", room);
      },
      create: (data, room) => {
        ctx.storage.transactionSync(() => {
          ctx.storage.kv.put<StoredData>("data", data);
          ctx.storage.kv.put<Stored>("room", room);
        });
      },
      // アラームも一緒に消える（互換性の日付が 2026-02-24 より後）
      clear: async () => ctx.storage.deleteAll(),
    },
    alarm: { set: async (at) => ctx.storage.setAlarm(at) },
    outbox: {
      broadcast: host.broadcast,
      *peers() {
        for (const connection of host.connections()) yield peerOf(connection);
      },
    },
    current,
    now: Date.now,
    newId: () => crypto.randomUUID(),
    log: (origin) => makeLog(host.env, origin, { room: host.name }),
  };
}
