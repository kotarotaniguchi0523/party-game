/**
 * ルームの核: 1つのルームのいまの状態を持つ、ただ1つの可変のセル。ルールはユースケース（usecase/）が持つ。I/O はしない。
 * Durable Object のサービス（room-service.ts）とテストが、同じこの入口からルームを動かす。
 */
import type { Dataset } from "../../../shared/dataset";
import type { ClientMessage, Pass, Phase, RoomPeek, RoomView, ServerMessage } from "../../../shared/protocol";
import type { Settings } from "../../../shared/rules";
import { authenticate, codeInUse, idleLimit } from "../domain/room";
import { createRoom, isDirty, join, receive, refuse, tick } from "../usecase/commands";
import type { Ctx, Decision, Outgoing, RoomState } from "../usecase/commands";
import { fromSaved, toSaved } from "../usecase/saved";
import type { SavedRoom } from "../usecase/saved";
import { alarmAtOf, dataOf, peekOf, phaseOf, snapshotOf, viewOf } from "../usecase/view";

/** ルームの外の境界。`datasets` はルームを作ったときのもの。DO に一緒に置き、新しい版を上げても動いているルームは変えない。 */
export type RoomDeps = {
  datasets: readonly Dataset[];
  now: () => number;
  newId: () => string;
};

export type RoomCore = {
  /** いまの局面。 */
  readonly phase: Phase;
  /** 前の `save` から変わったか。変わっていなければ書かなくてよい（書き込みは無料枠で数える）。 */
  readonly dirty: boolean;
  /** ルームを作ったときのデータセット。 */
  readonly datasets: readonly Dataset[];
  /** 保存する形。返したものを書いたとみなす（このあと `dirty` は変わるまで false）。 */
  save: () => SavedRoom;
  view: () => RoomView;
  /** 保存した局面 */
  savedView: () => RoomView;
  peek: () => RoomPeek;
  /** 参加する。ニックネームは入口（サーバー関数の検査）で整えてある。 */
  join: (input: {
    nickname: string;
    teamId: string | null;
  }) => { pass: Pass; out: Outgoing[] } | { error: "started" | "full" | "invalid" };
  /** 部屋番号をまだ使っているか。`idleMs` は最後の操作からの時間。 */
  inUse: (idleMs: number) => boolean;
  /** 最後の操作からこれだけたったら、保存を消す。 */
  idleLimit: () => number;
  authenticate: (memberId: string, token: string) => boolean;
  /** 端末に渡すデータセット。答えは開示のときに局面（`answers`）で渡す。 */
  data: () => ServerMessage;
  snapshot: () => ServerMessage;
  /** 端末から届いたメッセージを処理して、送るメッセージを返す。 */
  handle: (memberId: string, message: ClientMessage) => Outgoing[];
  /** 入れておくアラームの時刻。なければ null。 */
  alarmAt: () => number | null;
  /** アラーム。締切を過ぎていれば締め、時刻が来た出現を知らせる。 */
  deadline: () => Outgoing[];
  /** 保存できなかった操作を、送った人にだけ断る（何も変えない）。 */
  refuse: (memberId: string, message: ClientMessage) => Outgoing[];
};

/** ユースケースに渡す外のもの。時計はそのときの値を読む。 */
const ctxOf = (deps: RoomDeps): Ctx => ({ datasets: deps.datasets, now: deps.now(), newId: deps.newId });

/**
 * `state` から始めるルーム。`written` は最後に書いた状態（作ったばかりなら null）、`carried` は戻したときに締めて
 * まだ配っていない知らせ（次の操作かアラームの返事の頭に付ける）。
 */
function cell(deps: RoomDeps, start: { state: RoomState; written: RoomState | null; carried: Outgoing[] }): RoomCore {
  let { state, written, carried } = start;
  /** 決めたとおりに状態を置き換え、まだ配っていない知らせは配ったことにして、送るものを返す。 */
  const take = (decision: Decision): Outgoing[] => {
    ({ state } = decision);
    carried = [];
    return decision.out;
  };
  return {
    get phase() {
      return phaseOf(state);
    },
    get dirty() {
      return isDirty(written, state);
    },
    datasets: deps.datasets,
    save: () => {
      written = state;
      return toSaved(state, deps.datasets);
    },
    view: () => viewOf(state, deps.datasets),
    savedView: () => viewOf(written ?? state, deps.datasets),
    peek: () => peekOf(state),
    join: (input) => {
      const result = join(state, input, ctxOf(deps));
      if ("error" in result) return result;
      ({ state } = result);
      return { pass: result.pass, out: result.out };
    },
    inUse: (idleMs) => codeInUse(phaseOf(state), state.room.context.members.length, idleMs),
    idleLimit: () => idleLimit(state.room.context.members.length),
    authenticate: (memberId, token) => authenticate(state.tokens, memberId, token),
    data: () => dataOf(deps.datasets),
    snapshot: () => snapshotOf(state, ctxOf(deps)),
    handle: (memberId, message) => take(receive(state, carried, memberId, message, ctxOf(deps))),
    alarmAt: () => alarmAtOf(state, deps.datasets),
    deadline: () => take(tick(state, carried, ctxOf(deps))),
    refuse: (memberId, message) => refuse(state, memberId, message, ctxOf(deps)),
  };
}

/** 部屋番号 `code` の新しいルーム。 */
export const createRoomCore = (deps: RoomDeps, init: { code: string; settings: Settings }): RoomCore =>
  cell(deps, { state: createRoom(deps.datasets, init), written: null, carried: [] });

/**
 * 保存した形から戻す。`deps` にはルームを作ったときのデータセットを渡す。戻せない保存は null（ルームはなかったことになる）。
 * 休んでいるあいだに過ぎた締切と出現は、戻すときに進める（書く必要があり、知らせは次の操作かアラームで配る。例外59）。
 */
export function restoreRoomCore(deps: RoomDeps, saved: SavedRoom): RoomCore | null {
  const written = fromSaved(deps.datasets, saved);
  if (written === null) return null;
  const { state, out } = tick(written, [], ctxOf(deps));
  return cell(deps, { state, written, carried: out });
}
