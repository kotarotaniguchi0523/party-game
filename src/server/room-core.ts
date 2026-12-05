import { initialTransition, isUnhandled, transition, type EventFromLogic, type SnapshotFrom } from "xstate";
import { datasetOf, songOf, withoutAnswers, type Dataset } from "../shared/dataset";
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
import { GRACE_MS, MAX_MEMBERS, type Settings } from "../shared/rules";
import { demoMachine } from "./demo-machine";
import { rejected, type Ledger } from "./room-ledger";
import { createRoomMachine, finalStats, type RoomContext, type RoomMachine } from "./room-machine";

/** これだけ操作がなければ、同じ部屋番号を新しいルームに使ってよい。 */
const STALE_MS = 12 * 60 * 60 * 1000;
/** 誰も入っていないルームは、これだけで番号を空ける（作るだけ作って番号を使い切られないように）。 */
const EMPTY_MS = 10 * 60 * 1000;

export type Outgoing = { to: "all" | { memberId: string }; message: ServerMessage };
/** `datasets` はルームを作ったときのもの。DO に一緒に置き、新しい版を上げても動いているルームは変えない。 */
export type RoomCoreDeps = {
  datasets: readonly Dataset[];
  now: () => number;
  newId: () => string;
};
/** DO の SQLite に JSON で置く形。参加証の合言葉、取り消し用の点数、デモまで入る。 */
export type SavedRoom = {
  /** 司会者の操作の版番号（RoomView.version）。 */
  version: number;
  room: { value: Phase; context: RoomContext };
  demo: { value: DemoView["phase"]; context: Ledger } | null;
  tokens: Record<string, string>;
};

type RoomSnapshot = SnapshotFrom<RoomMachine>;
type DemoSnapshot = SnapshotFrom<typeof demoMachine>;

/** ルームの機械はデータセットだけで決まるので、起きるたびに作らず、データセットの組ごとに1つ作る。 */
const machines = new WeakMap<readonly Dataset[], RoomMachine>();
function machineFor(datasets: readonly Dataset[]): RoomMachine {
  let machine = machines.get(datasets);
  if (!machine) machines.set(datasets, (machine = createRoomMachine(datasets)));
  return machine;
}

/** デモを開いたままでも本番の機械に通す操作。受け付けるかは本番の機械が局面で決める。 */
const DURING_DEMO: ReadonlySet<AdminAction["kind"]> = new Set(["startGame", "undo", "addTeam"]);

/** 司会者の操作を機械のイベントにする。`kind` を `type` に読み替え、時計の値を添える（BETスタートが使う）。 */
const adminEvent = ({ kind, ...rest }: AdminAction, now: number) =>
  ({ type: kind, now, ...rest }) as EventFromLogic<RoomMachine>;

/** ルームのルールの核。I/O も本物の時計も持たず、DO から呼ばれて送るメッセージを返す。 */
export class RoomCore {
  /** 起こしたときに締め切った分。次に返す Outgoing の頭に付ける。 */
  private pending: Outgoing[] = [];
  private demo: DemoSnapshot | null = null;
  private tokens: Record<string, string> = {};
  private version = 0;
  private readonly machine: RoomMachine;
  private room: RoomSnapshot;

  private constructor(
    private readonly deps: RoomCoreDeps,
    toRoom: (machine: RoomMachine) => RoomSnapshot,
  ) {
    this.machine = machineFor(deps.datasets);
    this.room = toRoom(this.machine);
  }

  get phase(): Phase {
    return this.room.value;
  }

  /** ルームを作ったときのデータセット。 */
  get datasets(): readonly Dataset[] {
    return this.deps.datasets;
  }

  static create(deps: RoomCoreDeps, init: { code: string; settings: Settings }): RoomCore {
    return new RoomCore(deps, (machine) => initialTransition(machine, init)[0]);
  }

  /** 保存した形から戻す。`deps` にはルームを作ったときのデータセットを渡す。 */
  static restore(deps: RoomCoreDeps, saved: SavedRoom): RoomCore {
    const core = new RoomCore(deps, (machine) => machine.resolveState(saved.room));
    core.demo = saved.demo && demoMachine.resolveState(saved.demo);
    core.tokens = saved.tokens;
    core.version = saved.version;
    core.pending = core.deadline();
    return core;
  }

  save(): SavedRoom {
    const { room, demo } = this;
    return {
      version: this.version,
      room: { value: room.value, context: room.context },
      demo: demo && { value: demo.value, context: demo.context },
      tokens: this.tokens,
    };
  }

  view(): RoomView {
    const c = this.room.context;
    return {
      code: c.code,
      version: this.version,
      phase: this.phase,
      settings: c.settings,
      teams: c.teams.map((t) => ({ ...t, coins: c.coins[t.id] ?? 0 })),
      members: c.members,
      artistId: c.artistId,
      songId: c.songId,
      played: c.rounds.length,
      playedSongIds: c.rounds.filter((r) => r.artistId === c.artistId).map((r) => r.songId),
      deadline: c.deadline,
      bets: c.bets,
      answers: this.phase === "revealed" ? songOf(datasetOf(this.deps.datasets, c.artistId), c.songId)!.answers : null,
      final: this.phase === "finished" || this.phase === "closed" ? finalStats(c.rounds) : null,
      demo: this.demo && { phase: this.demo.value, coins: this.demo.context.coins, bets: this.demo.context.bets },
    };
  }

  peek(): RoomPeek {
    const { teams, members } = this.room.context;
    return {
      phase: this.phase,
      teams: teams.map((t) => ({ ...t, memberCount: members.filter((m) => m.teamId === t.id).length })),
    };
  }

  /** ニックネームは入口（サーバー関数の検査）で整えてある。 */
  join(input: {
    nickname: string;
    teamId: string;
  }): { pass: Pass; out: Outgoing[] } | { error: "started" | "full" | "invalid" } {
    if (this.phase !== "lobby") return { error: "started" };
    if (this.memberCount >= MAX_MEMBERS) return { error: "full" };
    const memberId = this.deps.newId();
    if (!this.step({ type: "join", memberId, nickname: input.nickname, teamId: input.teamId })) {
      return { error: "invalid" };
    }
    const token = this.deps.newId();
    this.tokens = { ...this.tokens, [memberId]: token };
    return { pass: { code: this.room.context.code, memberId, token }, out: this.broadcast() };
  }

  private get memberCount(): number {
    return this.room.context.members.length;
  }

  /** 部屋番号をまだ使っているか。`idleMs` は最後の操作からの時間。使っていなければ、同じ番号で新しいルームを作ってよい。 */
  inUse(idleMs: number): boolean {
    return this.phase !== "closed" && idleMs < (this.memberCount === 0 ? EMPTY_MS : STALE_MS);
  }

  authenticate(memberId: string, token: string): boolean {
    return Object.hasOwn(this.tokens, memberId) && this.tokens[memberId] === token;
  }

  /** 端末に渡すデータセット。答えは開示のときに局面（`answers`）で渡す。 */
  data(): ServerMessage {
    return { type: "room.data", datasets: this.deps.datasets.map(withoutAnswers) };
  }

  snapshot(): ServerMessage {
    return { type: "room.snapshot", serverNow: this.deps.now(), view: this.view() };
  }

  handle(memberId: string, message: ClientMessage): Outgoing[] {
    // 締め切った分の全員へのスナップショットは、このあとで全員に送り直すなら重ねて送らない
    const out = this.deadline();
    switch (message.type) {
      case "bet.place":
      case "bet.undo":
        return [...out, ...this.bet(memberId, message)];
      case "member.update":
        // 受け付けなかったら、送った端末に今の状態を返して表示を戻させる
        if (!this.step({ ...message, memberId })) return [...out, { to: { memberId }, message: this.snapshot() }];
        return this.broadcast();
      case "admin": {
        const result = this.admin(memberId, message.expectedVersion, message.action);
        return result[0]?.to === "all" ? result : [...out, ...result];
      }
    }
  }

  alarmAt(): number | null {
    const { deadline } = this.room.context;
    return deadline === null ? null : deadline + GRACE_MS;
  }

  /** 締切時刻 + 猶予を過ぎていれば締める。アラームからも呼び、操作はすべてこれを通ってから処理する。 */
  deadline(): Outgoing[] {
    const pending = this.pending;
    this.pending = [];
    const at = this.alarmAt();
    const now = this.deps.now();
    if (at === null || now < at) return pending;
    return this.step({ type: "deadline", now }) ? this.broadcast() : pending;
  }

  private bet(memberId: string, message: Extract<ClientMessage, { type: "bet.place" | "bet.undo" }>): Outgoing[] {
    const demo = this.demo !== null;
    const before = (this.demo ?? this.room).context;
    const { teamId } = this.room.context.members.find((m) => m.id === memberId)!;
    // 同じ操作番号のチップがもう置かれていたら、置き直さずに同じ結果を返す。ほかの端末のチップと同じ番号は断る
    const bet = message.type === "bet.place" && before.bets.find((b) => b.opId === message.opId);
    if (bet && bet.memberId !== memberId) return [{ to: { memberId }, message: rejected(message.opId, "invalid") }];
    if (bet) {
      const coins = before.coins[bet.teamId] ?? 0;
      const applied = { type: "bet.applied", op: { kind: "place", bet }, teamId: bet.teamId, coins, demo } as const;
      return [{ to: { memberId }, message: applied }];
    }
    const event = { ...message, memberId, teamId };
    // 受付中でない局面は機械が受け付けない。記録せずに断る
    const handled = this.demo ? this.stepDemo(event) : this.step(event);
    const outcome = handled ? (this.demo ?? this.room).context.last! : rejected(message.opId, "closed");
    if (outcome.type === "bet.rejected") return [{ to: { memberId }, message: outcome }];
    return [{ to: "all", message: { ...outcome, demo } }];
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
      case "demoRetry":
        if (!this.stepDemo({ type: action.kind })) return reject("invalid");
        break;
      case "demoEnd":
        if (!this.demo) return reject("invalid");
        this.demo = null;
        break;
      default: {
        // デモ中は本番を進めない。ただしロビーで開いたデモからの開始（デモを閉じて進める）、
        // 開示から入ったデモ中の開示の取り消し（例外45）、ロビーのデモ中のチーム追加（決定18）は通す
        if (this.demo && !DURING_DEMO.has(action.kind)) return reject("invalid");
        const before = this.room;
        if (!this.step(adminEvent(action, this.deps.now()))) return reject("invalid");
        if (action.kind === "startGame") this.demo = null;
        // デモ中に増えたチームにも練習用のコインを配る（デモを開いていなければ何もしない）
        if (action.kind === "addTeam") this.stepDemo({ type: "addTeam", teamId: this.room.context.teams.at(-1)!.id });
        // 局面か歌手が変わったときだけ版番号を上げる。設定やチームの追加では、ほかの司会者の操作を古くしない
        if (this.room.value !== before.value || this.room.context.artistId !== before.context.artistId) this.version++;
      }
    }
    // 送った人が次の操作を送れるよう、結果の局面のあとに受け付けたことを返す
    return [...this.broadcast(), { to: { memberId }, message: { type: "admin.accepted" } }];
  }

  /** 本番の機械にイベントを通す。どの遷移も受け付けなければ何も変えずに false。 */
  private step(event: EventFromLogic<RoomMachine>): boolean {
    const result = transition(this.machine, this.room, event);
    if (isUnhandled(this.room, result)) return false;
    [this.room] = result;
    return true;
  }

  /** デモの機械にイベントを通す。デモを開いていないか、受け付けなければ何も変えずに false。 */
  private stepDemo(event: EventFromLogic<typeof demoMachine>): boolean {
    if (!this.demo) return false;
    const result = transition(demoMachine, this.demo, event);
    if (isUnhandled(this.demo, result)) return false;
    [this.demo] = result;
    return true;
  }

  /** 全員へのスナップショット。 */
  private broadcast(): Outgoing[] {
    return [{ to: "all", message: this.snapshot() }];
  }
}
