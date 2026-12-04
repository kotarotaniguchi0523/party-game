import * as v from "valibot";
import { initialTransition, isUnhandled, transition, type EventFromLogic, type SnapshotFrom } from "xstate";
import { datasetOf, type Dataset } from "../shared/dataset";
import { DEMO_DATASET, DEMO_SONG } from "../shared/demo";
import { settleRound } from "../shared/payout";
import type {
  AdminAction,
  AdminRejectReason,
  ClientMessage,
  DemoView,
  Pass,
  Phase,
  RoomPeek,
  RoomView,
  ServerMessage,
} from "../shared/protocol";
import { GRACE_MS, NicknameSchema, type Settings } from "../shared/rules";
import { demoMachine } from "./demo-machine";
import { rejected, type Ledger } from "./room-ledger";
import { createRoomMachine, finalStats, type RoomContext, type RoomMachine } from "./room-machine";

export type Outgoing = { to: "all" | { memberId: string }; message: ServerMessage };
export type RoomCoreDeps = {
  datasets: readonly Dataset[];
  dataVersion: string;
  now: () => number;
  newId: () => string;
};
/** DO の SQLite に JSON で置く形。参加証の合言葉、取り消し用の点数、デモ、この曲の処理済みの操作番号まで入る。 */
export type SavedRoom = {
  /** 司会者の操作の版番号（RoomView.version）。 */
  version: number;
  /** 作ったときのデータセットの版。DO は起きたときに今の版と比べる。 */
  dataVersion: string;
  room: { value: Phase; context: RoomContext };
  demo: { value: DemoView["phase"]; context: Ledger } | null;
  tokens: Record<string, string>;
};

type RoomSnapshot = SnapshotFrom<RoomMachine>;
type DemoSnapshot = SnapshotFrom<typeof demoMachine>;

/** 司会者の操作を機械のイベントにする。`kind` を `type` に読み替え、時計の値を添える（BETスタートが使う）。 */
const adminEvent = ({ kind, ...rest }: AdminAction, now: number) =>
  ({ type: kind, now, ...rest }) as EventFromLogic<RoomMachine>;

/** ルームのルールの核。I/O も本物の時計も持たず、DO から呼ばれて送るメッセージを返す。 */
export class RoomCore {
  /** 起こしたときに締め切った分。次に返す Outgoing の頭に付ける。 */
  private pending: Outgoing[] = [];

  private constructor(
    private readonly deps: RoomCoreDeps,
    private readonly machine: RoomMachine,
    private room: RoomSnapshot,
    private demo: DemoSnapshot | null,
    private tokens: Record<string, string>,
    private version: number,
    private readonly dataVersion: string,
  ) {}

  private get phase(): Phase {
    return this.room.value;
  }

  static create(deps: RoomCoreDeps, init: { code: string; settings: Settings }): RoomCore {
    const machine = createRoomMachine(deps.datasets);
    const [room] = initialTransition(machine, init);
    return new RoomCore(deps, machine, room, null, {}, 0, deps.dataVersion);
  }

  static restore(deps: RoomCoreDeps, saved: SavedRoom): RoomCore {
    const machine = createRoomMachine(deps.datasets);
    const demo = saved.demo && demoMachine.resolveState(saved.demo);
    const room = machine.resolveState(saved.room);
    const core = new RoomCore(deps, machine, room, demo, saved.tokens, saved.version, saved.dataVersion);
    core.pending = core.expire();
    return core;
  }

  save(): SavedRoom {
    const { room, demo } = this;
    return {
      version: this.version,
      dataVersion: this.dataVersion,
      room: { value: room.value, context: room.context },
      demo: demo && { value: demo.value, context: demo.context },
      tokens: this.tokens,
    };
  }

  view(): RoomView {
    const c = this.room.context;
    const phase = this.room.value;
    const playing = phase === "titleShown" || phase === "betting" || phase === "locked";
    const dataset = datasetOf(this.deps.datasets, c.artistId);
    const song = dataset?.songs.find((s) => s.id === c.songId);
    return {
      code: c.code,
      version: this.version,
      dataVersion: this.dataVersion,
      phase,
      settings: c.settings,
      teams: c.teams.map((t) => ({ ...t, coins: c.coins[t.id] ?? 0 })),
      members: c.members,
      artistId: c.artistId,
      songId: c.songId,
      round: c.rounds.length + (playing ? 1 : 0),
      playedSongIds: c.rounds.filter((r) => r.artistId === c.artistId).map((r) => r.songId),
      deadline: c.deadline,
      bets: c.bets,
      // 開示の結果は賭けと曲から決まるので、持たずにその都度出す
      result: phase === "revealed" ? settleRound(c.bets, dataset!, song!) : null,
      final: phase === "finished" || phase === "closed" ? finalStats(c.rounds) : null,
      demo: this.demo && {
        phase: this.demo.value,
        coins: this.demo.context.coins,
        bets: this.demo.context.bets,
        result:
          this.demo.value === "practiceRevealed" ? settleRound(this.demo.context.bets, DEMO_DATASET, DEMO_SONG) : null,
      },
    };
  }

  peek(): RoomPeek {
    const { teams, members } = this.room.context;
    return {
      phase: this.room.value,
      teams: teams.map((t) => ({ ...t, memberCount: members.filter((m) => m.teamId === t.id).length })),
    };
  }

  join(input: {
    nickname: string;
    teamId: string;
  }): { pass: Pass; out: Outgoing[] } | { error: "started" | "invalid" } {
    if (this.phase !== "lobby") return { error: "started" };
    const nickname = v.safeParse(NicknameSchema, input.nickname);
    if (!nickname.success) return { error: "invalid" };
    const memberId = this.deps.newId();
    if (!this.step({ type: "join", memberId, nickname: nickname.output, teamId: input.teamId }))
      return { error: "invalid" };
    const token = this.deps.newId();
    this.tokens = { ...this.tokens, [memberId]: token };
    return { pass: { code: this.room.context.code, memberId, token }, out: this.broadcast() };
  }

  authenticate(memberId: string, token: string): boolean {
    return Object.hasOwn(this.tokens, memberId) && this.tokens[memberId] === token;
  }

  snapshot(): ServerMessage {
    return { type: "room.snapshot", serverNow: this.deps.now(), view: this.view() };
  }

  handle(memberId: string, message: ClientMessage): Outgoing[] {
    const out = this.expire();
    switch (message.type) {
      case "bet.place":
      case "bet.undo":
        return [...out, ...this.bet(memberId, message)];
      case "member.update": {
        // 受け付けなかったら、送った端末に今の状態を返して表示を戻させる
        if (!this.step({ ...message, memberId })) return [...out, { to: { memberId }, message: this.snapshot() }];
        return [...out, ...this.broadcast()];
      }
      case "admin":
        return [...out, ...this.admin(memberId, message.expectedVersion, message.action)];
    }
  }

  deadline(): Outgoing[] {
    return this.expire();
  }

  alarmAt(): number | null {
    const { deadline } = this.room.context;
    return deadline === null ? null : deadline + GRACE_MS;
  }

  /** 締切時刻 + 猶予を過ぎていれば締める。操作はすべてこれを通ってから処理する。 */
  private expire(): Outgoing[] {
    const pending = this.pending;
    this.pending = [];
    return this.step({ type: "deadline", now: this.deps.now() }) ? this.broadcast() : pending;
  }

  private bet(memberId: string, message: Extract<ClientMessage, { type: "bet.place" | "bet.undo" }>): Outgoing[] {
    const demo = this.demo !== null;
    const before = (this.demo ?? this.room).context;
    const { teamId } = this.room.context.members.find((m) => m.id === memberId)!;
    // 同じ操作番号のチップがもう置かれていたら、置き直さずに同じ結果を返す
    const bet = message.type === "bet.place" && before.bets.find((b) => b.opId === message.opId);
    if (bet) {
      const coins = before.coins[bet.teamId] ?? 0;
      const applied = { type: "bet.applied", op: { kind: "place", bet }, teamId: bet.teamId, coins, demo } as const;
      return [{ to: { memberId }, message: applied }];
    }
    const event = { ...message, memberId, teamId };
    const handled = this.demo
      ? !isUnhandled(this.demo, ([this.demo] = transition(demoMachine, this.demo, event)))
      : this.step(event);
    // 受付中でない局面は機械が受け付けない。記録せずに断る
    const outcome = handled ? (this.demo ?? this.room).context.last! : rejected(message.opId, "closed");
    return [{ to: outcome.type === "bet.applied" ? "all" : { memberId }, message: outcome }];
  }

  private admin(memberId: string, expectedVersion: number, action: AdminAction): Outgoing[] {
    const reject = (reason: AdminRejectReason): Outgoing[] => [
      { to: { memberId }, message: { type: "admin.rejected", version: this.version, reason } },
    ];
    if (expectedVersion !== this.version) return reject("stale");
    switch (action.kind) {
      case "demoStart":
        if (this.demo || !this.room.hasTag("demoAllowed")) return reject("invalid");
        [this.demo] = initialTransition(demoMachine, { teamIds: this.room.context.teams.map((t) => t.id) });
        break;
      case "demoReveal":
      case "demoRetry": {
        if (!this.demo) return reject("invalid");
        const result = transition(demoMachine, this.demo, { type: action.kind });
        if (isUnhandled(this.demo, result)) return reject("invalid");
        [this.demo] = result;
        break;
      }
      case "demoEnd":
        if (!this.demo) return reject("invalid");
        this.demo = null;
        break;
      default: {
        // デモ中は本番を進めない。ロビーで開いたデモからの開始だけは、デモを閉じてから進める。
        if (this.demo && action.kind !== "startGame") return reject("invalid");
        if (!this.step(adminEvent(action, this.deps.now()))) return reject("invalid");
        this.demo = null;
        // 設定とチームの追加は局面を変えないので、版番号を上げない（ほかの司会者の操作を古くしない）
        if (action.kind !== "updateSettings" && action.kind !== "addTeam") this.version++;
      }
    }
    return this.broadcast();
  }

  /** 本番の機械にイベントを通す。どの遷移も受け付けなければ何も変えずに false。 */
  private step(event: EventFromLogic<RoomMachine>): boolean {
    const result = transition(this.machine, this.room, event);
    if (isUnhandled(this.room, result)) return false;
    [this.room] = result;
    return true;
  }

  /** 全員へのスナップショット。 */
  private broadcast(): Outgoing[] {
    return [{ to: "all", message: this.snapshot() }];
  }
}
