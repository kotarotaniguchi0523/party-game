/**
 * ルームのサービス。Durable Object の入口（接続、メッセージ、アラーム、サーバー関数の RPC）ごとに、RoomCore に渡し、
 * 返ってきたものを外のもの（ports.ts）で行う: 変わったときだけ保存し、配り、アラームを合わせ、ログを書く。
 * 使わなくなったルームは、アラームで保存ごと消す。
 * ルールは持たない（usecase/ と、その下の workflow/ と domain/ が持つ）。
 */
import * as v from "valibot";
import type { Dataset } from "../../../shared/dataset";
import { ClientMessageSchema, CLOSE_REFUSED } from "../../../shared/protocol";
import type { ClientMessage, JoinRoomResult, RoomPeek, RoomView, ServerMessage } from "../../../shared/protocol";
import type { Settings } from "../../../shared/rules";
import { BURST, spend } from "../../flood";
import { serializeError } from "../../log.server";
import type { Log } from "../../log.server";
import type { Outgoing } from "../usecase/commands";
import type { Peer, RoomPorts } from "./ports";
import { createRoomCore, restoreRoomCore } from "./room-core";
import type { RoomCore } from "./room-core";
import { logRejection, logTransitions, markOf, restoredMark, sharedView } from "./room-log";
import type { RoomMark } from "./room-log";
import { datasetsOf, parseStored } from "./stored";
import { patchOf } from "../usecase/view";

/** 届いたメッセージ。JSON の文字列でなければ捨てる。 */
const IncomingSchema = v.pipe(v.string(), v.parseJson(), ClientMessageSchema);

/** 端末に送る `room.data` の文字列。データセットは変わらないので、データセットの組ごとに1回だけ作る。 */
const dataTexts = new WeakMap<readonly Dataset[], string>();
function dataTextOf(core: RoomCore): string {
  const made = dataTexts.get(core.datasets);
  if (made !== undefined) return made;
  const text = JSON.stringify(core.data());
  dataTexts.set(core.datasets, text);
  return text;
}

/** Durable Object の入口ごとの処理。 */
export type RoomService = {
  /** 休止から起きるたびに呼ぶ。戻さなかった保存は消す（終わるまでほかの入口を待たせる）。`requestId` は起こしたサーバー関数のリクエスト ID。 */
  start: (requestId?: string) => Promise<void>;
  /** 端末がつないだ。参加証を確かめ、盤面を描くデータを局面より先に送る。`requestId` はつないだリクエストの ID。 */
  connect: (peer: Peer, pass: { memberId: string; token: string }, requestId: string) => void;
  /** 端末からメッセージが届いた。 */
  message: (peer: Peer, raw: unknown) => void;
  /** 休止する WebSocket の接続のエラー（利用者の回線なので warn）。 */
  error: (error: unknown) => void;
  /**
   * アラームが鳴った。締切を過ぎていれば締め、使わなくなったルーム（最後の操作から `idleLimit`）は保存ごと消す。
   * 保存も消すこともできなければ投げて、ランタイムにアラームをやり直させる（2秒から間をあけて6回まで）。
   */
  alarm: () => Promise<void>;
  // ---- サーバー関数から呼ぶ（Durable Object の RPC）。`requestId` はこの呼び出しで書くログに付ける ----
  /** この部屋番号でルームを作成。使われている番号なら false。書けなければ投げ、前のルームはそのまま残る。 */
  create: (settings: Settings, requestId: string) => boolean;
  peek: () => RoomPeek | null;
  /** 参加する。保存できなければ投げる（サーバー関数は 500 を返す）。 */
  join: (input: { nickname: string; teamId: string | null }, requestId: string) => JoinRoomResult;
};

/**
 * 動いているルーム。`mark` は最後にログに書いた局面（保存と一緒に置く）、`touchedAt` は部屋番号を空けるかの目安にする
 * 最後の操作の時刻（保存した時刻）。
 */
type Live = { core: RoomCore; mark: RoomMark; touchedAt: number };

export function createRoomService(ports: RoomPorts): RoomService {
  const { store, outbox, current } = ports;
  let live: Live | null = null;
  /** いま入れてあるアラームの時刻（null はなし）。起きた直後は分からないので undefined にし、最初の保存で1回入れ直す。 */
  let alarmAt: number | null | undefined;
  // 端末が持つ局面と番号。全員へはこの差分で送る
  let shared: RoomView | null = null;
  let rev = Math.floor(Math.random() * 2 ** 30);

  const depsFor = (own: readonly Dataset[]) => ({ datasets: own, now: ports.now, newId: ports.newId });

  /** 保存してある局面から戻す。起きたときと、保存できなかったときに呼ぶ。戻さなかった保存が残っていれば true。 */
  function load(log: Log): boolean {
    const { room, data } = store.read();
    if (room === undefined && data === undefined) {
      live = null;
      return false;
    }
    const stored = parseStored(room);
    const own = datasetsOf(data, current);
    // 形の合わない保存、機械の版が違う保存、データを一緒に置いていない保存は戻さない。ルームはなかったことになり、
    // 同じ番号で作り直せる
    const core = stored && own && restoreRoomCore(depsFor(own), stored.saved);
    if (stored && core) {
      // 戻すときに締め切った分（休止中に締切を過ぎた）は、保存してあった局面からの移り変わりとして次の保存で書く
      live = { core, mark: restoredMark(stored.mark, core.view()), touchedAt: stored.touchedAt };
      if (stored.rev !== undefined) ({ shared, rev } = { shared: core.savedView(), rev: stored.rev });
      return false;
    }
    live = null;
    log.info("room discarded");
    return true;
  }

  /** 局面を書く。部屋番号を空けるかの目安にする最後の操作の時刻と、ログに書いた局面も一緒に置く（書く行は増えない）。 */
  function write(room: Live, mark: RoomMark, sent: number): void {
    const at = ports.now();
    store.write({ saved: room.core.save(), touchedAt: at, mark, rev: sent });
    room.touchedAt = at;
  }

  /** 最後の操作からの時間。 */
  const idleMs = (room: Live): number => ports.now() - room.touchedAt;

  /**
   * 変わったときだけ保存して、配って、アラームを合わせる（schedule）。保存できなかった操作を端末に見せないよう、保存が先。
   * 却下や重複のように何も変わらない操作は書かず（無料枠は1日10万行）、最後の操作にも数えない。
   * 書けなければ（無料枠を使い切ったときなど）、覚えている状態を保存してある状態に戻し、何も配らずに false。
   * 局面が移ったら、保存できたあとに `log` で 1 行ずつ書く（room-log.ts）。
   */
  function commit(room: Live, out: Outgoing[], log: Log): boolean {
    const view = sharedView(out);
    const mark = view ? markOf(view) : room.mark;
    const { dirty } = room.core;
    const prepared = prepare(out, { shared, rev });
    if (dirty) {
      try {
        write(room, mark, prepared.rev);
      } catch (error) {
        log.error("room save failed", error);
        load(log);
        return false;
      }
    }
    if (view) logTransitions(log, room.mark, view);
    room.mark = mark;
    deliver(prepared);
    if (shared !== null) shared = room.core.view();
    // 変わっていなければ、入れてあるアラームは合っている（起きた直後で分からなくても触らない）
    if (dirty || alarmAt !== undefined) schedule(room, log);
    return true;
  }

  /** commit して、保存できなければ投げる（サーバー関数は 500 を返し、アラームはランタイムがやり直す）。 */
  function commitOrThrow(room: Live, out: Outgoing[], log: Log): void {
    if (!commit(room, out, log)) throw new Error("room save failed");
  }

  /** アラームを、ルームが要る時刻（締切か次の出現）か保存を消す時刻に合わせる。要る時刻がなければそのまま。 */
  function schedule(room: Live, log: Log): void {
    const deadline = room.core.alarmAt();
    const kept = deadline === null ? typeof alarmAt === "number" : alarmAt === deadline;
    if (kept) return;
    alarmAt = deadline ?? room.touchedAt + room.core.idleLimit();
    void setAlarm(alarmAt, log);
  }

  /** アラームを `at` に入れる。入れられなかったら、入れてあるアラームは分からないことにして、次の保存で入れ直す。 */
  async function setAlarm(at: number, log: Log): Promise<void> {
    try {
      await ports.alarm.set(at);
    } catch (error) {
      alarmAt = undefined;
      log.error("room alarm failed", error);
    }
  }

  function deliver(prepared: Prepared): void {
    ({ shared, rev } = prepared);
    for (const { to, text } of prepared.texts) {
      if (to === "all") outbox.broadcast(text);
      else {
        // 接続の ID や札は端末が決められるので使わず、connect で確かめた参加証で送り先を選ぶ
        for (const peer of outbox.peers()) {
          if (peer.who?.memberId === to.memberId) peer.send(text);
        }
      }
    }
  }

  const send = (out: Outgoing[]): void => deliver(prepare(out, { shared, rev }));

  /** 読み直したルームで、送った人にだけ断る（commit が保存に失敗すると読み直す）。戻せなければ断らない。 */
  const refusal = (memberId: string, message: ClientMessage): Outgoing[] => live?.core.refuse(memberId, message) ?? [];

  function receive(peer: Peer, raw: unknown, log: Log): void {
    const { who } = peer;
    // 同じ部屋番号で作り直す前のルームにいた端末から、遅れて届いたメッセージは捨てる
    const room = live;
    const authenticated = who !== null && room?.core.authenticate(who.memberId, who.token) === true;
    if (!authenticated) {
      log.debug("room message rejected", { reason: "unauthenticated" });
      return;
    }
    // 枠を使い切った接続は、壊れた端末か悪意とみて切る（保存と配信で無料枠を食わせない）
    const now = ports.now();
    const allowance = spend(who, now);
    if (allowance < 0) {
      // 切ったあとに届いていた分では、記録も切り直しもしない
      if (peer.open) {
        log.warn("room flood");
        peer.close(1008, "too many messages");
      }
      return;
    }
    peer.remember({ ...who, allowance, at: now });
    const message = v.safeParse(IncomingSchema, raw);
    if (!message.success) {
      // 中身は書かない（ニックネームが入っていることがある）
      log.debug("room message rejected", { reason: "malformed" });
      return;
    }
    const out = room.core.handle(who.memberId, message.output);
    logRejection(log, who.memberId, message.output, out);
    const saved = commit(room, out, log);
    // 保存できなかった操作は、保存してある状態に戻してから、送った人にだけ断る
    if (!saved) send(refusal(who.memberId, message.output));
  }

  /** 戻さなかった保存を消す。消せなくても、同じ番号で作り直すときに上書きされる。 */
  async function discard(log: Log): Promise<void> {
    try {
      await store.clear();
      alarmAt = null;
    } catch (error) {
      log.error("room cleanup failed", error);
    }
  }

  return {
    async start(requestId?: string): Promise<void> {
      const log = ports.log(requestId === undefined ? { trigger: "wake" } : { requestId });
      let leftover: boolean;
      try {
        leftover = load(log);
      } catch (error) {
        // 投げると PartyServer が書く（JSON でない）ので、先に同じ項目で書いておく
        log.error("room start failed", error);
        throw error;
      }
      if (leftover) await discard(log);
    },

    connect(peer: Peer, pass: { memberId: string; token: string }, requestId: string): void {
      const core = live?.core;
      if (core?.authenticate(pass.memberId, pass.token)) {
        peer.remember({ ...pass, allowance: BURST, at: ports.now() });
        peer.send(dataTextOf(core));
        peer.send(JSON.stringify({ ...core.snapshot(), rev }));
        return;
      }
      // 参加証そのものはログに入れない
      ports.log({ requestId }).warn("room connection refused", { reason: core ? "pass" : "noRoom" });
      peer.close(CLOSE_REFUSED, "refused");
    },

    message(peer: Peer, raw: unknown): void {
      const log = ports.log({ trigger: "message" });
      try {
        receive(peer, raw, log);
      } catch (error) {
        // 投げると PartyServer が JSON でない行を書いて捨てるので、同じ項目で書いて、ここで止める。
        // 途中まで進んだかもしれない状態は捨て、保存してある状態に戻す（配っていないので、端末とずれない）
        log.error("room message failed", error);
        load(log);
      }
    },

    error(error: unknown): void {
      ports.log({ trigger: "message" }).warn("room connection error", { error: serializeError(error) });
    },

    async alarm(): Promise<void> {
      // 鳴ったアラームは消えている。まだ使っているルームなら、締切を過ぎていれば締めて、次のアラームを入れ直す
      alarmAt = null;
      const log = ports.log({ trigger: "alarm" });
      const room = live;
      const stillUsed = room !== null && idleMs(room) < room.core.idleLimit();
      if (stillUsed) {
        commitOrThrow(room, room.core.deadline(), log);
        return;
      }
      // 使わなくなったルーム（と、戻さなかった保存の残り）は、保存ごと消す。つないだままの端末は切る
      live = null;
      for (const peer of outbox.peers()) peer.close(CLOSE_REFUSED, "expired");
      await store.clear();
      if (room) log.info("room expired", { phase: room.core.phase });
    },

    create(settings: Settings, requestId: string): boolean {
      if (live?.core.inUse(idleMs(live))) return false;
      const log = ports.log({ requestId });
      const core = createRoomCore(depsFor(current.datasets), { code: ports.code, settings });
      const mark = markOf(core.view());
      // いま入っているデータセットをこのルームのものとして、局面と一緒に置く（データは作るときだけ）
      const touchedAt = ports.now();
      store.create(
        { version: current.version, datasets: current.datasets },
        { saved: core.save(), touchedAt, mark, rev },
      );
      if (live) log.info("room replaced", { phase: live.core.phase });
      for (const peer of outbox.peers()) peer.close(CLOSE_REFUSED, "replaced");
      live = { core, mark, touchedAt };
      shared = null;
      // 誰も入らないままでも保存が消えるように、作ったときにアラームを入れる（前のルームのものは置き換わる）
      schedule(live, log);
      return true;
    },

    peek(): RoomPeek | null {
      return live?.core.peek() ?? null;
    },

    join(input: { nickname: string; teamId: string | null }, requestId: string): JoinRoomResult {
      if (live === null) return { error: "notFound" };
      const result = live.core.join(input);
      if ("error" in result) return result;
      commitOrThrow(live, result.out, ports.log({ requestId }));
      return { pass: result.pass };
    },
  };
}

type Held = { shared: RoomView | null; rev: number };
type Prepared = Held & { texts: { to: Outgoing["to"]; text: string }[] };

/** 送る文と、送ったあとの端末の局面と番号 */
function prepare(out: Outgoing[], held: Held): Prepared {
  let next = held;
  const texts = out.flatMap(({ to, message }) => {
    if (message.type !== "room.snapshot") return [{ to, text: JSON.stringify(message) }];
    if (to !== "all") return [{ to, text: JSON.stringify({ ...message, rev: next.rev }) }];
    const patch = next.shared && patchOf(next.shared, message.view);
    if (next.shared !== null && patch === null) return [];
    const base = next.rev;
    next = { shared: message.view, rev: base + 1 };
    const sent: ServerMessage = patch
      ? { type: "room.patch", serverNow: message.serverNow, base, rev: next.rev, ...patch }
      : { ...message, rev: next.rev };
    return [{ to, text: JSON.stringify(sent) }];
  });
  return { texts, ...next };
}
