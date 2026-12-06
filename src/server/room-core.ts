import { initialTransition, isUnhandled, transition } from "xstate";
import type { EventFromLogic, Snapshot, SnapshotFrom } from "xstate";
import { restoreActor } from "xstate/persist";
import { datasetOf, songOf, withoutAnswers } from "../shared/dataset";
import type { Dataset } from "../shared/dataset";
import type {
  AdminAction,
  AdminRejectReason,
  BetRejectReason,
  ClientMessage,
  Pass,
  Phase,
  RoomPeek,
  RoomView,
  ServerMessage,
} from "../shared/protocol";
import { GRACE_MS, MAX_MEMBERS } from "../shared/rules";
import type { Settings } from "../shared/rules";
import { demoMachine } from "./demo-machine";
import { createRoomMachine, finalStats } from "./room-machine";
import type { RoomMachine } from "./room-machine";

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
/** 機械の保存（`getPersistedSnapshot`）。機械の版は `machine.version` に入る。 */
type Persisted = Snapshot<unknown> & { machine?: { id: string; version: string } };
/** DO の SQLite に JSON で置く形。参加証の合言葉、取り消し用の点数、デモまで入る。 */
export type SavedRoom = {
  /** 司会者の操作の版番号（RoomView.version）。 */
  version: number;
  room: Persisted;
  demo: Persisted | null;
  tokens: Record<string, string>;
};

type RoomSnapshot = SnapshotFrom<RoomMachine>;
type DemoSnapshot = SnapshotFrom<typeof demoMachine>;
type AppliedBet = Extract<ServerMessage, { type: "bet.applied" }>;
/** 書き込むもの。どれも変えるときは新しい値に置き換える（中身を書き換えない）ので、同じ値かで変わったかが分かる。 */
type Durable = { room: RoomSnapshot; demo: DemoSnapshot | null; tokens: Record<string, string>; version: number };

const rejected = (opId: string, reason: BetRejectReason) => ({ type: "bet.rejected", opId, reason }) as const;
const adminRejected = (version: number, reason: AdminRejectReason) =>
  ({ type: "admin.rejected", version, reason }) as const;
/** 賭けを受け付けた知らせ。`coins` は受け付けたあとの残高で、そのチームの分を載せる。 */
const applied = (op: AppliedBet["op"], teamId: string, coins: Record<string, number>, demo: boolean): AppliedBet => ({
  type: "bet.applied",
  op,
  teamId,
  coins: coins[teamId] ?? 0,
  demo,
});

/** 機械と同じ版で保存したか。ルームは長く残らないので、違う版の保存は移し替えずに捨てる。 */
const sameVersion = (machine: { version?: string }, persisted: Persisted) =>
  persisted.machine?.version === machine.version;

/** ルームの機械はデータセットだけで決まるので、起きるたびに作らず、データセットの組ごとに1つ作る。 */
const machines = new WeakMap<readonly Dataset[], RoomMachine>();
function machineFor(datasets: readonly Dataset[]): RoomMachine {
  let machine = machines.get(datasets);
  if (!machine) machines.set(datasets, (machine = createRoomMachine(datasets)));
  return machine;
}

/** デモを開いたままでも本番の機械に通す操作。受け付けるかは本番の機械が局面で決める。 */
const DURING_DEMO: ReadonlySet<AdminAction["kind"]> = new Set(["startGame", "undo", "addTeam"]);

/** デモの機械が受ける司会者の操作。ほかは本番の機械に通す。 */
type DemoAction = Extract<AdminAction, { kind: "demoStart" | "demoReveal" | "demoRetry" | "demoEnd" }>;

/** 司会者の操作を本番の機械のイベントにする。`kind` を `type` に読み替え、BETスタートには時計の値を添える。 */
function adminEvent(action: Exclude<AdminAction, DemoAction>, now: number): EventFromLogic<RoomMachine> {
  switch (action.kind) {
    case "updateSettings":
      return { type: action.kind, settings: action.settings };
    case "changeArtist":
      return { type: action.kind, artistId: action.artistId };
    case "showTitle":
    case "nextSong":
      return { type: action.kind, songId: action.songId };
    case "betStart":
      return { type: action.kind, now };
    default:
      return { type: action.kind };
  }
}

/** ルームのルールの核。I/O も本物の時計も持たず、DO から呼ばれて送るメッセージを返す。 */
export class RoomCore {
  /** 起こしたときに締め切った分。次に返す Outgoing の頭に付ける。 */
  private pending: Outgoing[] = [];
  private demo: DemoSnapshot | null = null;
  private tokens: Record<string, string> = {};
  private version = 0;
  /** 最後に `save` で渡したもの（戻したルームは戻したもの）。作ったばかりなら null。 */
  private saved: Durable | null = null;
  private readonly machine: RoomMachine;
  private room: RoomSnapshot;

  private readonly deps: RoomCoreDeps;

  private constructor(deps: RoomCoreDeps, toRoom: (machine: RoomMachine) => RoomSnapshot) {
    this.deps = deps;
    this.machine = machineFor(deps.datasets);
    this.room = toRoom(this.machine);
  }

  get phase(): Phase {
    return this.room.value;
  }

  /** 前の `save` から変わったか。変わっていなければ書かなくてよい（書き込みは無料枠で数える）。 */
  get dirty(): boolean {
    const { saved } = this;
    return (
      saved === null ||
      this.room !== saved.room ||
      this.demo !== saved.demo ||
      this.tokens !== saved.tokens ||
      this.version !== saved.version
    );
  }

  /** ルームを作ったときのデータセット。 */
  get datasets(): readonly Dataset[] {
    return this.deps.datasets;
  }

  static create(deps: RoomCoreDeps, init: { code: string; settings: Settings }): RoomCore {
    return new RoomCore(deps, (machine) => initialTransition(machine, init)[0]);
  }

  /**
   * 保存した形から戻す。`deps` にはルームを作ったときのデータセットを渡す。
   * 機械の版が違う保存や、局面にならない保存は戻さずに null（ルームはなかったことになる）。
   */
  static restore(deps: RoomCoreDeps, saved: SavedRoom): RoomCore | null {
    const machine = machineFor(deps.datasets);
    if (!sameVersion(machine, saved.room) || (saved.demo && !sameVersion(demoMachine, saved.demo))) return null;
    const room = restoreActor(machine, saved.room).getSnapshot();
    const demo = saved.demo && restoreActor(demoMachine, saved.demo).getSnapshot();
    if (room.status !== "active" || (demo && demo.status !== "active")) return null;
    const core = new RoomCore(deps, () => room);
    core.demo = demo;
    core.tokens = saved.tokens;
    core.version = saved.version;
    // 締め切るより前に覚える。戻すときに締めた分は書く
    core.saved = core.durable();
    core.pending = core.deadline();
    return core;
  }

  /** 保存に入るもの。どれも書き換えずに作り直すので、同じものかどうかで変わったかが分かる。 */
  private durable(): Durable {
    const { room, demo, tokens, version } = this;
    return { room, demo, tokens, version };
  }

  save(): SavedRoom {
    this.saved = this.durable();
    const { room, demo, tokens, version } = this.saved;
    return {
      version,
      room: this.machine.getPersistedSnapshot(room),
      demo: demo && demoMachine.getPersistedSnapshot(demo),
      tokens,
    };
  }

  view(): RoomView {
    const { context } = this.room;
    return {
      code: context.code,
      version: this.version,
      phase: this.phase,
      settings: context.settings,
      teams: context.teams.map((t) => ({ ...t, coins: context.coins[t.id] ?? 0 })),
      members: context.members,
      artistId: context.artistId,
      songId: context.songId,
      played: context.rounds.length,
      playedSongIds: context.rounds.filter((r) => r.artistId === context.artistId).map((r) => r.songId),
      deadline: context.deadline,
      bets: context.bets,
      answers: this.room.matches("revealed")
        ? songOf(datasetOf(this.deps.datasets, context.artistId), context.songId)!.answers
        : null,
      final: this.phase === "finished" || this.phase === "closed" ? finalStats(context.rounds) : null,
      demo: this.demo && { phase: this.demo.value, coins: this.demo.context.coins, bets: this.demo.context.bets },
    };
  }

  peek(): RoomPeek {
    const { teams, members } = this.room.context;
    return {
      phase: this.phase,
      teams: teams.map((t) => ({ ...t, memberCount: members.filter((member) => member.teamId === t.id).length })),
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
      case "member.update": {
        const next = this.next({ ...message, memberId });
        // 受け付けなかったら、送った端末に今の状態を返して表示を戻させる
        if (!next) return [...out, { to: { memberId }, message: this.snapshot() }];
        // 同じ名前とチームを選び直しただけなら、保存も配信もしない
        if (JSON.stringify(next.context.members) === JSON.stringify(this.room.context.members)) return out;
        this.room = next;
        return this.broadcast();
      }
      case "admin": {
        const result = this.admin(memberId, message.expectedVersion, message.action);
        return result[0]!.to === "all" ? result : [...out, ...result];
      }
    }
  }

  alarmAt(): number | null {
    return this.room.matches("betting") ? this.room.context.deadline + GRACE_MS : null;
  }

  /** 締切時刻 + 猶予を過ぎていれば締める。アラームからも呼び、操作はすべてこれを通ってから処理する。 */
  deadline(): Outgoing[] {
    const { pending } = this;
    this.pending = [];
    const at = this.alarmAt();
    const now = this.deps.now();
    if (at === null || now < at) return pending;
    return this.step({ type: "deadline" }) ? this.broadcast() : pending;
  }

  /**
   * 保存できなかった操作を、送った人にだけ断る。ほかの人にはまだ何も配っていない。
   * 却下の知らせは今あるものを使う（賭けは `invalid`、司会者の操作は `invalid`、名前とチームは今の状態で戻させる）。
   */
  refuse(memberId: string, message: ClientMessage): Outgoing[] {
    const to = { memberId };
    switch (message.type) {
      case "bet.place":
      case "bet.undo":
        return [{ to, message: rejected(message.opId, "invalid") }];
      case "member.update":
        return [{ to, message: this.snapshot() }];
      case "admin":
        return [{ to, message: adminRejected(this.version, "invalid") }];
    }
  }

  private bet(memberId: string, message: Extract<ClientMessage, { type: "bet.place" | "bet.undo" }>): Outgoing[] {
    const reply = (out: ServerMessage): Outgoing[] => [{ to: { memberId }, message: out }];
    const demo = this.demo !== null;
    const before = (this.demo ?? this.room).context;
    const { teamId } = this.room.context.members.find((member) => member.id === memberId)!;
    // 同じ操作番号のチップがもう置かれていたら、置き直さずに同じ結果を返す。ほかの端末のチップと同じ番号は断る
    const bet = message.type === "bet.place" ? before.bets.find((b) => b.opId === message.opId) : undefined;
    if (bet !== undefined && bet.memberId !== memberId) return reply(rejected(message.opId, "invalid"));
    if (bet !== undefined) return reply(applied({ kind: "place", bet }, bet.teamId, before.coins, demo));
    const event = { ...message, memberId, teamId };
    // 機械が理由を付けて断ったら、その理由を返す
    const checked = this.demo ? this.demo.check(event) : this.room.check(event);
    if (checked.status === "rejected") return reply(rejected(message.opId, checked.rejections[0].reasons[0].type));
    // 受付中でない局面は機械が受け付けない。記録せずに断る
    if (!(this.demo ? this.stepDemo(event) : this.step(event))) return reply(rejected(message.opId, "closed"));
    const after = (this.demo ?? this.room).context;
    if (message.type === "bet.place") {
      const placed = after.bets.find((b) => b.opId === message.opId);
      // 機械が受け付けた賭けは、受け付けたあとの台帳に必ずある
      if (!placed) throw new Error(`accepted bet is missing: ${message.opId}`);
      return [{ to: "all", message: applied({ kind: "place", bet: placed }, teamId, after.coins, demo) }];
    }
    const undone = before.bets.find((b) => b.opId === message.target);
    // 機械が取り消しを受け付けたなら、取り消す前の台帳に元の賭けがある
    if (!undone) throw new Error(`undone bet is missing: ${message.target}`);
    return [
      {
        to: "all",
        message: applied(
          { kind: "undo", opId: message.opId, target: message.target },
          undone.teamId,
          after.coins,
          demo,
        ),
      },
    ];
  }

  private admin(memberId: string, expectedVersion: number, action: AdminAction): Outgoing[] {
    const reject = (reason: AdminRejectReason): Outgoing[] => [
      { to: { memberId }, message: adminRejected(this.version, reason) },
    ];
    if (expectedVersion !== this.version) return reject("stale");
    switch (action.kind) {
      case "demoStart":
        if (this.demo || !this.room.hasTag("demoAllowed")) return reject("invalid");
        this.demo = initialTransition(demoMachine, { teamIds: this.room.context.teams.map((t) => t.id) })[0];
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
        if (this.room.value !== before.value || this.room.context.artistId !== before.context.artistId) {
          this.version += 1;
        }
      }
    }
    // 送った人が次の操作を送れるよう、結果の局面のあとに受け付けたことを返す
    return [...this.broadcast(), { to: { memberId }, message: { type: "admin.accepted" } }];
  }

  /** 本番の機械にイベントを通したときの次の状態。どの遷移も受け付けなければ null（何も変えない）。 */
  private next(event: EventFromLogic<RoomMachine>): RoomSnapshot | null {
    const result = transition(this.machine, this.room, event);
    return isUnhandled(this.room, result) ? null : result[0];
  }

  /** 本番の機械にイベントを通す。どの遷移も受け付けなければ何も変えずに false。 */
  private step(event: EventFromLogic<RoomMachine>): boolean {
    const next = this.next(event);
    if (!next) return false;
    this.room = next;
    return true;
  }

  /** デモの機械にイベントを通す。デモを開いていないか、受け付けなければ何も変えずに false。 */
  private stepDemo(event: EventFromLogic<typeof demoMachine>): boolean {
    if (!this.demo) return false;
    const result = transition(demoMachine, this.demo, event);
    if (isUnhandled(this.demo, result)) return false;
    this.demo = result[0];
    return true;
  }

  /** 全員へのスナップショット。 */
  private broadcast(): Outgoing[] {
    return [{ to: "all", message: this.snapshot() }];
  }
}
