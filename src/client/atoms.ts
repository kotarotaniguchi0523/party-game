/**
 * 端末の状態はすべてここに置く。使う側は `import * as atoms from "…/client/atoms"` で読み込み、
 * `atoms.snapshot` や `atoms.cardStack(wordId)` のように書く。atom をほかのファイルに作らない。
 *
 * store はルームごとに作る。サーバーから届いたメッセージは `atoms.receive` に渡し、
 * 画面からの操作は `atoms.placeBet`、`atoms.undoLast`、`atoms.requestAdmin` などに渡す。
 */
import { atom, type Getter } from "jotai/vanilla";
import { selectAtom } from "jotai/vanilla/utils";
import { atomFamily } from "jotai-family";
import { boardOf, type Dataset } from "../shared/dataset";
import { DEMO_DATASET, DEMO_SONG } from "../shared/demo";
import { payout, ranking as rank } from "../shared/payout";
import type { AdminAction, Bet, ClientMessage, RoomView, ServerMessage } from "../shared/protocol";
import { CHIPS, type Chip } from "../shared/rules";

/** 設計の 6.3。参加証を持ってルームの画面に入ったあとの状態だけを持つ。 */
export type Connection = "connecting" | "syncing" | "live" | "reconnecting" | "refused";
/** 送ったが、まだ返事が来ていない操作。 */
export type PendingOp =
  | { kind: "place"; opId: string; wordId: string; amount: Chip }
  | { kind: "undo"; opId: string; target: string };
/** カードに積んで見せるチップ1枚。`pending` は返事待ち（置いた直後か、取り消し中）。 */
export type StackChip = { opId: string; wordId: string; teamId: string; amount: number; pending: boolean };
export type Screen = "lobby" | "board" | "roundResult" | "final";
/** 演出の段階（要件の「演出の仕様」）。 */
export type WinTier = "none" | "small" | "medium" | "large" | "jackpot";

// ---- 元の値 ----

/** この端末に入っているデータセットとその版。 */
export const data = atom<{ version: string; datasets: readonly Dataset[] }>({ version: "", datasets: [] });
/** サーバーが送った局面。 */
export const snapshot = atom<RoomView | null>(null);
export const myId = atom<string | null>(null);
/** サーバーの時計 − 端末の時計（ミリ秒）。 */
export const clockOffset = atom(0);
export const connection = atom<Connection>("connecting");
export const selectedChip = atom<Chip>(CHIPS[0]);
export const pendingOps = atom<readonly PendingOp[]>([]);
/** 司会者モード。この端末だけのもので、サーバーには伝えない。 */
export const hostMode = atom(false);
/** 確認ダイアログを開いている操作。 */
export const confirm = atom<AdminAction | null>(null);
/** 司会者の操作を送って、返事を待っているあいだ true。 */
export const adminBusy = atom(false);
/** 画面の上に短く出す知らせ。同じ文でも出し直せるよう番号を付ける。 */
export const notice = atom<{ id: number; text: string } | null>(null);
/** 却下されたチップを置こうとしたカード。カードを揺らすのに使う。 */
export const rejection = atom<{ id: number; wordId: string } | null>(null);
/** サーバーへの送り口。つないだときに差し替える。 */
export const outbox = atom<{ post: (message: ClientMessage) => void }>({ post: () => {} });

// ---- 作る値 ----

/** いま賭ける先。デモ中は練習用の台帳、そうでなければ本番。 */
export const table = atom((get) => {
  const view = get(snapshot);
  if (!view) return null;
  if (view.demo) {
    const { phase, bets, result } = view.demo;
    return { demo: true, open: phase === "practicing", bets, result, dataset: DEMO_DATASET, song: DEMO_SONG };
  }
  const dataset = get(data).datasets.find((each) => each.artist.id === view.artistId);
  const song = dataset?.songs.find((each) => each.id === view.songId);
  return { demo: false, open: view.phase === "betting", bets: view.bets, result: view.result, dataset, song };
});

/** チームと、いま使える残高。デモ中は練習用の残高になる。 */
export const teams = atom((get) => {
  const view = get(snapshot);
  if (!view) return [];
  const demoCoins = view.demo?.coins;
  return demoCoins ? view.teams.map((team) => ({ ...team, coins: demoCoins[team.id] ?? 0 })) : view.teams;
});

/** チームの並び順（チームの色を決める）。チームが増えたときだけ変わる。 */
export const teamIds = selectAtom(
  snapshot,
  (view) => view?.teams.map((team) => team.id) ?? [],
  (a, b) => a.join() === b.join(),
);

export const me = atom((get) => get(snapshot)?.members.find((member) => member.id === get(myId)) ?? null);
export const myTeam = atom((get) => get(teams).find((team) => team.id === get(me)?.teamId) ?? null);
export const ranking = atom((get) => rank(get(teams)));

/** いまの盤面に並べるワード。 */
export const board = atom((get) => {
  const current = get(table);
  return current?.dataset && current.song ? boardOf(current.dataset, current.song) : [];
});

/** 自チームの残高から、返事待ちのチップを引いた額。 */
export const spendable = atom((get) => {
  let coins = get(myTeam)?.coins ?? 0;
  for (const op of get(pendingOps)) if (op.kind === "place") coins -= op.amount;
  return coins;
});

export const canBet = atom((get) => get(connection) === "live" && get(table)?.open === true && get(me) !== null);

const chips = atom((get): StackChip[] => {
  const current = get(table);
  if (!current) return [];
  const pending = get(pendingOps);
  const undoing = new Set(pending.map((op) => (op.kind === "undo" ? op.target : "")));
  const teamId = get(me)?.teamId ?? "";
  return [
    ...current.bets.map(({ opId, wordId, teamId, amount }) => ({
      opId,
      wordId,
      teamId,
      amount,
      pending: undoing.has(opId),
    })),
    ...pending.flatMap((op) => (op.kind === "place" ? [{ ...op, teamId, pending: true }] : [])),
  ];
});

const sameChips = (a: StackChip[], b: StackChip[]) =>
  a.length === b.length && a.every((chip, i) => chip.opId === b[i]?.opId && chip.pending === b[i]?.pending);

/** そのカードに積むチップ（全チームの確定分と、自分の返事待ちの分）。変わったカードだけが描き直される。 */
export const cardStack = atomFamily((wordId: string) =>
  selectAtom(chips, (all) => all.filter((chip) => chip.wordId === wordId), sameChips),
);

/** このラウンドで自チームが賭けた額（返事待ちを含む）。 */
export const myStake = atom((get) => {
  const teamId = get(me)?.teamId;
  let sum = 0;
  for (const chip of get(chips)) if (chip.teamId === teamId) sum += chip.amount;
  return sum;
});

/** 開示した曲で自チームに戻ったコインと、演出の段階。大穴は盤面でいちばん高いオッズのワードを当てたとき。 */
export const myWin = atom((get): { coins: number; tier: WinTier } | null => {
  const current = get(table);
  const teamId = get(me)?.teamId;
  if (!current?.result || !current.dataset || !current.song || !teamId) return null;
  const board = boardOf(current.dataset, current.song);
  const answers = new Set(current.result.answers);
  const hits = current.bets.filter((bet) => bet.teamId === teamId && answers.has(bet.wordId));
  const odds = (wordId: string) => board.find((word) => word.id === wordId)?.odds ?? 0;
  const coins = hits.reduce((sum, bet) => sum + payout(bet.amount, odds(bet.wordId)), 0);
  const top = board.reduce((a, b) => (b.odds > a.odds ? b : a));
  const jackpot = hits.some((bet) => bet.wordId === top.id);
  const tier = jackpot ? "jackpot" : coins >= 1000 ? "large" : coins >= 300 ? "medium" : coins > 0 ? "small" : "none";
  return { coins, tier };
});

/** 取り消しボタンで外すチップ。この端末が最後に置いた1枚。 */
export const lastChip = atom((get): Bet | null => {
  const current = get(table);
  if (!current?.open) return null;
  const undoing = new Set(get(pendingOps).map((op) => (op.kind === "undo" ? op.target : "")));
  return current.bets.findLast((bet) => bet.memberId === get(myId) && !undoing.has(bet.opId)) ?? null;
});

/** 設計の 6.6。局面から出す画面を決める。 */
export const screen = atom((get): Screen | null => {
  const view = get(snapshot);
  if (!view) return null;
  if (view.demo) return "board";
  switch (view.phase) {
    case "lobby":
      return "lobby";
    case "revealed":
      return "roundResult";
    case "finished":
    case "closed":
      return "final";
    default:
      return "board";
  }
});

/** サーバーと端末でデータセットの版が違う。読み込み直してもらう。 */
export const dataStale = atom((get) => {
  const view = get(snapshot);
  return view !== null && view.dataVersion !== get(data).version;
});

// ---- 操作 ----

// 同じ文や同じカードでも出し直せるよう、知らせと却下に番号を付ける
let serial = 0;
export const notify = atom(null, (_get, set, text: string) => set(notice, { id: ++serial, text }));

/** 端末の時計で締切時刻を過ぎた。サーバーの締め切りが届く前でもタップを受け付けない（要件の例外12）。 */
const pastDeadline = (get: Getter) => {
  const deadline = get(snapshot)?.deadline;
  return typeof deadline === "number" && Date.now() + get(clockOffset) >= deadline;
};

const BET_REJECTED = {
  insufficient: "コインが足りません",
  closed: "受付は終わりました",
  notYours: "ほかの人のチップは外せません",
  invalid: "賭けられませんでした",
} as const;

function applyBet(
  view: RoomView,
  { op, teamId, coins, demo }: Extract<ServerMessage, { type: "bet.applied" }>,
): RoomView {
  const next = (bets: Bet[]) =>
    op.kind === "place" ? [...bets, op.bet] : bets.filter((bet) => bet.opId !== op.target);
  if (!demo) {
    const teams = view.teams.map((team) => (team.id === teamId ? { ...team, coins } : team));
    return { ...view, bets: next(view.bets), teams };
  }
  if (!view.demo) return view;
  return {
    ...view,
    demo: { ...view.demo, bets: next(view.demo.bets), coins: { ...view.demo.coins, [teamId]: coins } },
  };
}

/** サーバーから届いたメッセージを入れる。 */
export const receive = atom(null, (get, set, message: ServerMessage) => {
  const settle = (opId: string) => set(pendingOps, (ops) => ops.filter((op) => op.opId !== opId));
  switch (message.type) {
    case "room.snapshot":
      // つないだ直後の局面が正。入っていない返事待ちは届いていないので、手元へ戻す。
      if (get(connection) !== "live") set(pendingOps, []);
      if (get(snapshot)?.version !== message.view.version) set(confirm, null);
      set(snapshot, message.view);
      set(myId, message.you.memberId);
      set(clockOffset, message.serverNow - Date.now());
      set(adminBusy, false);
      set(connection, "live");
      break;
    case "bet.applied": {
      const view = get(snapshot);
      if (view) set(snapshot, applyBet(view, message));
      settle(message.op.kind === "place" ? message.op.bet.opId : message.op.opId);
      break;
    }
    case "bet.rejected": {
      const op = get(pendingOps).find((each) => each.opId === message.opId);
      if (op?.kind === "place") set(rejection, { id: ++serial, wordId: op.wordId });
      settle(message.opId);
      set(notify, BET_REJECTED[message.reason]);
      break;
    }
    case "admin.rejected":
      set(adminBusy, false);
      set(notify, message.reason === "stale" ? "ほかの人が先に進めました" : "いまはその操作ができません");
      break;
  }
});

/** 選んでいるチップを、そのワードに1枚置く。返事を待たずに積んで見せる。置いたら true。 */
export const placeBet = atom(null, (get, set, wordId: string): boolean => {
  if (!get(canBet) || pastDeadline(get)) return false;
  const amount = get(selectedChip);
  if (amount > get(spendable)) {
    set(rejection, { id: ++serial, wordId });
    set(notify, BET_REJECTED.insufficient);
    return false;
  }
  const opId = crypto.randomUUID();
  set(pendingOps, (ops) => [...ops, { kind: "place", opId, wordId, amount }]);
  get(outbox).post({ type: "bet.place", opId, wordId, amount });
  return true;
});

/** この端末が最後に置いたチップを1枚外す。 */
export const undoLast = atom(null, (get, set) => {
  const target = get(lastChip)?.opId;
  if (!target || !get(canBet) || pastDeadline(get)) return;
  const opId = crypto.randomUUID();
  set(pendingOps, (ops) => [...ops, { kind: "undo", opId, target }]);
  get(outbox).post({ type: "bet.undo", opId, target });
});

/** ロビーでニックネームやチームを変える。 */
export const updateMember = atom(null, (get, _set, change: { nickname?: string; teamId?: string }) =>
  get(outbox).post({ type: "member.update", ...change }),
);

/** 司会者の操作を送る。版番号を付けるので、2人が同時に押しても片方だけが通る。 */
export const admin = atom(null, (get, set, action: AdminAction) => {
  const view = get(snapshot);
  if (!view || get(adminBusy) || get(connection) !== "live") return;
  set(confirm, null);
  set(adminBusy, true);
  get(outbox).post({ type: "admin", expectedVersion: view.version, action });
});

const NEEDS_CONFIRM: ReadonlySet<AdminAction["kind"]> = new Set(["reveal", "final", "end"]);

/** 大事な操作は確認ダイアログを挟み、ほかはそのまま送る。 */
export const requestAdmin = atom(null, (_get, set, action: AdminAction) =>
  NEEDS_CONFIRM.has(action.kind) ? set(confirm, action) : set(admin, action),
);
