/**
 * 届いた局面（RoomView）から、画面に出す局面を作る純粋な関数。atoms.ts の receive が受け付けた賭けを入れるのと、
 * この端末が送ってまだ返事の届いていない変更を重ねるのに使う（atom はここに作らない）。
 */
import type { PendingOp, PlaceOp } from "./flows";
import type { Bet, BetOp, RoomView, ServerMessage, Stage, SyncView } from "../shared/protocol";
import { canRemoveLastTeam, GLOW_LEAD_MS } from "../shared/rules";

/** 送ったチームの変更。`teamId` の null は、どのチームにも入らない。 */
export type TeamRequest = { teamId: string | null };

/** 局面に、そのチームがあるか。null（どのチームにも入らない）は、いつもある。 */
const knownTeam = (view: RoomView, teamId: string | null): boolean =>
  teamId === null || view.teams.some((team) => team.id === teamId);

/**
 * 届いた局面に、送ってまだ届いていない変更を重ねる。自分のチームの変更（局面にあるチームへの最後のもの）と、司会者の
 * チームの削減（`removing` が最後のチームで、ロビーで外せるときだけ）。ロビーでなければ断られるので重ねない。
 * 操作は1本の WebSocket で順に届くので、サーバーも重ねた変更のあとで次を受ける。
 */
export function withPending(
  view: RoomView,
  me: string | null,
  requests: readonly TeamRequest[],
  removing: string | null,
): RoomView {
  // チームを変えられ、減らせるのはロビーでだけ（ほかの局面ではサーバーが断る）
  const lobby = view.phase === "lobby";
  const request = lobby ? requests.findLast(({ teamId }) => knownTeam(view, teamId)) : undefined;
  const members = request
    ? view.members.map((member) => (member.id === me ? { ...member, teamId: request.teamId } : member))
    : view.members;
  const removes =
    lobby &&
    view.teams.at(-1)?.id === removing &&
    view.demo === null &&
    canRemoveLastTeam({ teams: view.teams, members });
  return { ...view, members, teams: removes ? view.teams.slice(0, -1) : view.teams };
}

/** 局面で、この端末の人がそのチームに入っているか。 */
const joined = (view: RoomView, me: string | null, { teamId }: TeamRequest): boolean =>
  view.members.some((member) => member.id === me && member.teamId === teamId);

/** 送ったチームの変更を待ち終えるか。局面でそのチームに入ったか、サーバーが断る局面（そのチームがない、ロビーでない）。 */
const settlesTeam = (view: RoomView, me: string | null, request: TeamRequest): boolean =>
  view.phase !== "lobby" || !knownTeam(view, request.teamId) || joined(view, me, request);

/**
 * 送った順のチームの変更から、届いた局面で待ち終えたものを前から下ろす（先頭が届くまでは後ろも待つ）。
 * 下ろした最後の変更がそのとおりにならず、待つものもなければ `refused`。チームがなくなったときは知らせない
 * （ID は並び順なので、増やし直した同じ ID のチームへあとで変わりうる）。
 */
export function settleTeams(
  view: RoomView,
  me: string | null,
  requests: readonly TeamRequest[],
): { pending: readonly TeamRequest[]; refused: boolean } {
  const waiting = requests.findIndex((request) => !settlesTeam(view, me, request));
  if (waiting !== -1) return { pending: requests.slice(waiting), refused: false };
  const last = requests.at(-1);
  return { pending: [], refused: view.phase !== "lobby" && last !== undefined && !joined(view, me, last) };
}

/**
 * 台帳に、受け付けた操作を入れる。同じ操作の知らせが2回届いても（送り直しの返事）、2枚にはしない。
 * 取り消しの2回目は外すものがない。
 */
const withOp = (list: Bet[], op: BetOp): Bet[] => {
  if (op.kind === "undo") return list.filter((bet) => bet.opId !== op.target);
  return list.some((bet) => bet.opId === op.bet.opId) ? list : [...list, op.bet];
};

/** 受け付けた賭けを局面に入れる。残高は届いた値にする（2回目も同じ値）。デモの賭けは、練習の台帳と残高に入れる。 */
export function applyBet(
  view: RoomView,
  { op, teamId, coins, demo }: Extract<ServerMessage, { type: "bet.applied" }>,
): RoomView {
  if (demo) {
    // デモを開いていない局面には、練習の台帳がない
    if (view.demo === null) return view;
    const practice = { ...view.demo, bets: withOp(view.demo.bets, op), coins: { ...view.demo.coins, [teamId]: coins } };
    return { ...view, demo: practice };
  }
  const updated = view.teams.map((team) => (team.id === teamId ? { ...team, coins } : team));
  return { ...view, bets: withOp(view.bets, op), teams: updated };
}

/** 差分を局面に入れる */
export function patched(
  view: RoomView,
  { view: changes, glows }: Extract<ServerMessage, { type: "room.patch" }>,
): RoomView {
  const next = { ...view, ...changes };
  if (glows === undefined || next.sync === null) return next;
  const known = new Set(next.sync.glows.map(({ id }) => id));
  return { ...next, sync: { ...next.sync, glows: [...next.sync.glows, ...glows.filter(({ id }) => !known.has(id))] } };
}

/** いまの局面。デモを開いているあいだはデモの局面（practicing、practiceRevealed）。 */
export const stageOf = (view: RoomView): Stage => view.demo?.phase ?? view.phase;

/** みんなが盤面や結果を見る局面。進んだら司会者のシートを閉じる（司会者も賭けて、結果を見られるように）。 */
const WATCH: ReadonlySet<Stage> = new Set([
  "titleShown",
  "betting",
  "revealed",
  "finished",
  "closed",
  "practicing",
  "practiceRevealed",
]);
/** 見る局面と版番号（同じ局面に戻っても別のものに数える）。見る局面でなければ null。 */
export function watchKey(view: RoomView | null): string | null {
  if (!view) return null;
  const now = stageOf(view);
  return WATCH.has(now) ? `${now}:${view.version}` : null;
}
/** 結果の画面を出す局面（本番の開示。デモを開いていない）。 */
export const showsRoundResult = (view: RoomView): boolean => view.phase === "revealed" && view.demo === null;

/** つなぎ直す前と同じ曲（デモなら同じ練習）の賭けの途中か。 */
const sameTable = (before: RoomView, after: RoomView) =>
  before.demo || after.demo
    ? before.demo?.phase === "practicing" && after.demo?.phase === "practicing"
    : before.songId === after.songId &&
      before.played === after.played &&
      (after.phase === "betting" || after.phase === "locked");

/** つないだ直後の局面に入っていない、返事待ちのチップ。曲が進んでいたら数えない（届いて精算まで済んだかもしれない）。 */
export function undelivered(before: RoomView | null, view: RoomView, ops: readonly PendingOp[]): PlaceOp[] {
  const resumed = before !== null && sameTable(before, view);
  const kept = new Set([...view.bets, ...(view.demo?.bets ?? [])].map((bet) => bet.opId));
  return resumed ? ops.filter((op): op is PlaceOp => op.kind === "place" && !kept.has(op.opId)) : [];
}

/**
 * 開示の演出を出す曲の次の値。その曲の開示を初めて受けたときに始め、デモから戻ったときや読み込み直しでは始めない。
 * 結果の画面を離れたらやめる。
 */
export function nextFanfare(before: RoomView | null, view: RoomView, current: number | null): number | null {
  const firstReveal = before !== null && (before.phase !== "revealed" || before.played !== view.played);
  if (showsRoundResult(view)) return firstReveal ? view.played : current;
  return null;
}

/** 最終結果の演出を出すかの次の値。最終結果に進んだら立て、離れたら下ろす。読み込み直しと、閉じたときには立て直さない。 */
export function nextFinale(before: RoomView | null, view: RoomView, shown: boolean): boolean {
  switch (view.phase) {
    case "finished":
      return shown || (before !== null && before.phase !== "finished");
    case "closed":
      return shown;
    default:
      return false;
  }
}

type CardGlow = { id: string; count: number; delayMs: number };

/** そのワードの最後の発光（ID に同期の時刻と局面を足す）、回数、光り始めるまでの差（ミリ秒）。 */
export function cardGlowOf(
  { glows, startedAt }: SyncView,
  wordId: string,
  now: number,
  scene: string,
): CardGlow | null {
  const mine = glows.filter((glow) => glow.wordId === wordId);
  // 届いた順でなく時刻で選ぶ
  const last = mine.toSorted((a, b) => a.at - b.at).at(-1);
  if (last === undefined) return null;
  const count = new Set(mine.map((glow) => glow.id)).size;
  return { id: `${last.id}@${startedAt}${scene}`, count, delayMs: last.at - GLOW_LEAD_MS - now };
}

/** 同じ発光がまた届いたら、届いたときの差のままにする。 */
export function keptGlow(glow: CardGlow | null, prev?: CardGlow | null): CardGlow | null {
  if (glow === null || prev?.id !== glow.id) return glow;
  return prev.count === glow.count ? prev : { ...prev, count: glow.count };
}
