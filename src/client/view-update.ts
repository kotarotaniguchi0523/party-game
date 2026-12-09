/**
 * 届いた局面（RoomView）から、画面に出す局面を作る純粋な関数。atoms.ts の receive が受け付けた賭けを入れるのと、
 * この端末が送ってまだ返事の届いていない変更を重ねるのに使う（atom はここに作らない）。
 */
import type { Bet, BetOp, RoomView, ServerMessage } from "../shared/protocol";
import { canRemoveLastTeam } from "../shared/rules";

/** 送ったチームの変更。`teamId` の null は、どのチームにも入らない。 */
export type TeamRequest = { teamId: string | null };

/** 局面に、そのチームがあるか。null（どのチームにも入らない）は、いつもある。 */
const knownTeam = (view: RoomView, teamId: string | null): boolean =>
  teamId === null || view.teams.some((team) => team.id === teamId);

/**
 * 届いた局面に、この端末が送ってまだ局面に届いていない変更を重ねる（賭けの返事待ちと同じく、返事を待たずに見せる）。
 * 自分のチームの変更（送った順の `requests` のうち、局面にあるチームへの最後の変更。ロビーでないときと、局面にない
 * チームへの変更は断られるので重ねない）と、司会者が送ったチームの削減（`removing` のチームが最後にあり、ロビーで外せる
 * ときだけ外す。重ねたチームの変更のあとで確かめる）。
 * 操作は1本の WebSocket で順に届くので、重ねたまま次の操作を送っても、サーバーは重ねた変更のあとで受ける。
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
 * 送った順のチームの変更（`requests`）から、届いた局面で待ち終えたものを前から下ろす。サーバーは送った順に受けるので、
 * 先頭が局面に届くまでは後ろも待つ（A→B→A と選び直したとき、B より前の局面に A が出ていても待ち終えない）。
 * ロビーを離れて、下ろした最後の変更がそのとおりにならず、ほかに待つものもなければ断られたので、`refused` を立てる。
 * チームがなくなったときは知らせない（チームの ID は並び順なので、増やし直した同じ ID のチームへ、あとで変わることがある）。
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
