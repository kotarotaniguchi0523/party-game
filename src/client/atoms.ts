/**
 * 端末の状態はすべてここに置く。使う側は `import * as atoms from "…/client/atoms"` で読み込み、
 * `atoms.snapshot` や `atoms.cardStack(wordId)` のように書く。atom をほかのファイルに作らない。
 *
 * store はルームごとに作る。サーバーから届いたメッセージは `atoms.receive` に渡し、
 * 画面からの操作は `atoms.placeBet`、`atoms.undoLast`、`atoms.requestAdmin` などに渡す。
 */
import { atom } from "jotai/vanilla";
import type { Getter } from "jotai/vanilla";
import { selectAtom } from "jotai/vanilla/utils";
import { atomFamily } from "jotai-family";
import { boardOf, datasetOf, songOf } from "../shared/dataset";
import type { Dataset } from "../shared/dataset";
import { DEMO_DATASET, DEMO_SONG } from "../shared/demo";
import { ranking as rank, settleRound } from "../shared/payout";
import { isDemoStage } from "../shared/protocol";
import type { AdminAction, Bet, ClientMessage, RoomView, ServerMessage, Stage } from "../shared/protocol";
import { CHIPS } from "../shared/rules";
import type { Chip } from "../shared/rules";

/** 設計の 6.3。参加証を持ってルームの画面に入ったあとの状態だけを持つ。 */
type Connection = "connecting" | "syncing" | "live" | "reconnecting" | "refused" | "unreachable";
/** 送ったが、まだ返事が来ていない操作。 */
type PendingOp =
  | { kind: "place"; opId: string; wordId: string; amount: Chip }
  | { kind: "undo"; opId: string; target: string };
/** カードに積んで見せるチップ1枚。`pending` は返事待ち（置いた直後か、取り消し中）。 */
type StackChip = { opId: string; wordId: string; teamId: string; amount: number; pending: boolean };
type Screen = "lobby" | "board" | "roundResult" | "final";
/** 司会者の操作の流れ。確認ダイアログで聞いている（confirming）か、送って返事を待っている（sending）。 */
type AdminRequest =
  | { status: "idle" }
  | { status: "confirming"; action: AdminAction }
  | { status: "sending"; action: AdminAction };
/** 演出の段階（要件の「演出の仕様」）。 */
export type WinTier = "none" | "small" | "medium" | "large" | "jackpot";

// ---- 元の値 ----

/** ルームが使うデータセット。つないだときにルームから届く（答えは抜いてある）。 */
export const data = atom<readonly Dataset[]>([]);
/** サーバーが送った局面。 */
export const snapshot = atom<RoomView | null>(null);
/** この端末のメンバー。参加証から、store を作るときに入れる。 */
export const myId = atom<string | null>(null);
/** サーバーの時計 − 端末の時計（ミリ秒）。 */
export const clockOffset = atom(0);
export const connection = atom<Connection>("connecting");
export const selectedChip = atom<Chip>(CHIPS[0]);
export const pendingOps = atom<readonly PendingOp[]>([]);
/** 司会者モード。この端末だけのもので、サーバーには伝えない。 */
export const hostMode = atom(false);
/** 司会者の操作。確認ダイアログ、返事待ち、送れるかはここから出す。 */
const adminRequest = atom<AdminRequest>({ status: "idle" });
/** 画面の上に短く出す知らせ。同じ文でも出し直せるよう番号を付ける。 */
export const notice = atom<{ id: number; text: string } | null>(null);
/** 却下されたチップを置こうとしたカード。カードを揺らすのに使う。 */
const rejection = atom<{ id: number; wordId: string } | null>(null);
/**
 * 却下されたか、つなぎ直しで届いていなかった自分のチップ。カードから手元へ飛ばして戻す。
 * 1回だけの知らせで、トレイが飛ばしたら空にする。局面が変わったときも空にする（もうカードの上にない）。
 */
export const returned = atom<readonly Extract<PendingOp, { kind: "place" }>[]>([]);
/** 開示の演出（コインと音）を出す曲。その曲の開示を初めて受けたときの、開示まで済んだ曲の数。 */
const fanfareRound = atom<number | null>(null);
/** 最終結果の演出を出す。最終結果に進んだのを受けたときに立て、最終結果の画面を離れたら下ろす。 */
export const finale = atom(false);
/** サーバーへの送り口。つないだときに差し替える。 */
export const outbox = atom<{ post: (message: ClientMessage) => void }>({
  post: () => {
    // つなぐまでは送らない
  },
});

// ---- 作る値 ----

/**
 * 局面の1項目。賭けが届いても変わらない項目だけを読む画面は、描き直さない。
 * `snapshot` が届く前は undefined（画面は届いてから描くので、使う側で `!` を付けてよい）。
 */
const field = <K extends keyof RoomView>(key: K) => selectAtom(snapshot, (view) => view?.[key]);
export const code = field("code");
export const version = field("version");
export const phase = field("phase");
export const settings = field("settings");
export const members = field("members");
/** 部屋のチーム（並び順がチームの色）。デモ中も本番の残高のまま。 */
export const roomTeams = field("teams");
export const artistId = field("artistId");
const songId = field("songId");
/** 開示まで済んだ曲の数。 */
export const played = field("played");
export const playedSongIds = field("playedSongIds");
export const deadline = field("deadline");
/** 開示した曲の正解ワード。revealed のときだけ。 */
const answers = field("answers");
/** いまの局面。デモを開いているあいだはデモの局面（practicing、practiceRevealed）。 */
export const stageOf = (view: RoomView): Stage => view.demo?.phase ?? view.phase;
export const stage = selectAtom(snapshot, (view) => (view ? stageOf(view) : undefined));

/** 画面に出すラウンドの番号（1から）。曲を待っているあいだと曲の途中は、次の曲かいまの曲を数え、設定の曲数で止める。 */
export const round = atom((get) => {
  const current = get(phase);
  const next =
    current === "waiting" || current === "titleShown" || current === "betting" || current === "locked" ? 1 : 0;
  return Math.min((get(played) ?? 0) + next, get(settings)?.songCount ?? 0);
});

/** いま賭ける曲。デモ中は練習の盤面。賭けや残高だけが変わったときは同じものを返す。 */
export const table = atom((get) => {
  const current = get(stage);
  if (current && isDemoStage(current)) {
    return { demo: true, open: current === "practicing", dataset: DEMO_DATASET, song: DEMO_SONG };
  }
  const dataset = datasetOf(get(data), get(artistId) ?? null);
  return { demo: false, open: current === "betting", dataset, song: songOf(dataset, get(songId) ?? null) };
});
/** いまの曲だけ。局面が変わっても曲（またはデモの盤面）が同じなら同じものを返す。 */
const tune = selectAtom(
  table,
  ({ dataset, song }) => ({ dataset, song }),
  (a, b) => a.dataset === b.dataset && a.song === b.song,
);

const NO_BETS: Bet[] = [];
/** いまの曲に置かれたチップ。デモ中は練習用の台帳。 */
const bets = atom((get) => {
  const view = get(snapshot);
  return (view?.demo ? view.demo.bets : view?.bets) ?? NO_BETS;
});
/**
 * 開示の結果。賭けと曲から決まるので、開示のあと（デモの開示も）に端末で出す。開示の前は null。
 * 本番の曲の答えは端末のデータセットにないので、開示の局面に載った正解ワードを使う。
 */
export const result = atom((get) => {
  const current = get(stage);
  const { dataset, song } = get(tune);
  if (!dataset || !song) return null;
  if (current === "practiceRevealed") return settleRound(get(bets), dataset, song);
  const revealed = get(answers);
  return current === "revealed" && revealed ? settleRound(get(bets), dataset, { ...song, answers: revealed }) : null;
});

/** チームと、いま使える残高。デモ中は練習用の残高になる。 */
const teams = atom((get) => {
  const view = get(snapshot);
  if (!view) return [];
  const demoCoins = view.demo?.coins;
  return demoCoins ? view.teams.map((team) => ({ ...team, coins: demoCoins[team.id] ?? 0 })) : view.teams;
});

/** チームの並び順（チームの色を決める）。チームが増えたときだけ変わる。 */
export const teamIds = selectAtom(
  snapshot,
  (view) => view?.teams.map((team) => team.id) ?? [],
  (a, b) => a.join(",") === b.join(","),
);

export const me = atom((get) => get(members)?.find((member) => member.id === get(myId)) ?? null);
export const myTeam = atom((get) => get(teams).find((team) => team.id === get(me)?.teamId) ?? null);
/** 順位表。メンバーのいないチームは載せない。`color` はチームの色の番号（全チームの並び順）。 */
export const ranking = atom((get) => {
  const all = get(teams);
  const joined = new Set(get(members)?.map((member) => member.teamId));
  return rank(all.filter((team) => joined.has(team.id))).map((entry) => ({ ...entry, color: all.indexOf(entry.team) }));
});

/** いまの盤面に並べるワード。曲が変わったときだけ作り直す。 */
export const board = atom((get) => {
  const { dataset, song } = get(tune);
  return dataset && song ? boardOf(dataset, song) : [];
});

/** 自チームの残高から、返事待ちのチップを引いた額。 */
export const spendable = atom((get) => {
  let coins = get(myTeam)?.coins ?? 0;
  for (const op of get(pendingOps)) if (op.kind === "place") coins -= op.amount;
  return coins;
});

/** つながっていて、操作を送れる。 */
export const live = atom((get) => get(connection) === "live");
export const canBet = atom((get) => get(live) && get(table).open && get(me) !== null);
/** 確認ダイアログで聞いている操作。 */
export const confirm = atom((get) => {
  const request = get(adminRequest);
  return request.status === "confirming" ? request.action : null;
});
/** 司会者の操作を送って、受け付けたか断ったかの返事を待っているあいだ true。 */
export const adminBusy = atom((get) => get(adminRequest).status === "sending");

/** 開示の演出（コインと音）を出すか。デモ中と、結果の画面を離れたあとは出さない。 */
export const fanfare = atom((get) => {
  const view = get(snapshot);
  return view?.phase === "revealed" && !view.demo && view.played === get(fanfareRound);
});

/** 取り消しを送って、返事を待っているチップ。 */
const undoing = atom((get) => new Set(get(pendingOps).flatMap((op) => (op.kind === "undo" ? [op.target] : []))));

const chips = atom((get): StackChip[] => {
  const pending = get(pendingOps);
  const undo = get(undoing);
  const myTeamId = get(me)?.teamId ?? "";
  return [
    ...get(bets).map(({ opId, wordId, teamId, amount }) => ({ opId, wordId, teamId, amount, pending: undo.has(opId) })),
    ...pending.flatMap((op) => (op.kind === "place" ? [{ ...op, teamId: myTeamId, pending: true }] : [])),
  ];
});

/** カードごとに分けたチップ。 */
const chipsByWord = atom((get) => {
  const byWord = new Map<string, StackChip[]>();
  for (const chip of get(chips)) {
    const stack = byWord.get(chip.wordId);
    if (stack) stack.push(chip);
    else byWord.set(chip.wordId, [chip]);
  }
  return byWord;
});

const NO_CHIPS: StackChip[] = [];
const sameChips = (a: StackChip[], b: StackChip[]) =>
  a.length === b.length && a.every((chip, i) => chip.opId === b[i]!.opId && chip.pending === b[i]!.pending);

/** そのカードに積むチップ（全チームの確定分と、自分の返事待ちの分）。変わったカードだけが描き直される。 */
export const cardStack = atomFamily((wordId: string) =>
  selectAtom(chipsByWord, (byWord) => byWord.get(wordId) ?? NO_CHIPS, sameChips),
);

/** そのカードで却下された印。変わったらカードを揺らす。ほかのカードの却下では変わらない。 */
export const cardRejection = atomFamily((wordId: string) =>
  selectAtom(rejection, (rejected) => (rejected?.wordId === wordId ? rejected.id : null)),
);

/** このラウンドで自チームが賭けた額（返事待ちを含む）。 */
export const myStake = atom((get) => {
  const teamId = get(me)?.teamId;
  let sum = 0;
  for (const chip of get(chips)) if (chip.teamId === teamId) sum += chip.amount;
  return sum;
});

/**
 * 開示した曲で自チームが増やしたコイン（賭けた分を引いた差し引き）と、演出の段階。増えていなければ演出はしない。大穴は盤面でいちばん高いオッズのワードを当てたとき。
 * `paid` は開示で残高に足された額（賭けた分を含む）。上の帯の残高をここから数え上げる。
 */
export const myWin = atom((get): { coins: number; paid: number; tier: WinTier } | null => {
  const settled = get(result);
  const words = get(board);
  const teamId = get(me)?.teamId;
  if (!settled || words.length === 0 || !teamId) return null;
  const coins = Math.max(0, settled.deltas[teamId] ?? 0);
  // いちばん高いオッズのワードが複数あれば、そのどれを当てても大穴
  const top = Math.max(...words.map((word) => word.odds));
  const tops = new Set(words.filter((word) => word.odds === top).map((word) => word.id));
  const hitIds = new Set(settled.answers);
  const jackpot =
    coins > 0 && get(bets).some((bet) => bet.teamId === teamId && tops.has(bet.wordId) && hitIds.has(bet.wordId));
  const tier = jackpot ? "jackpot" : coins >= 1000 ? "large" : coins >= 300 ? "medium" : coins > 0 ? "small" : "none";
  return { coins, paid: settled.payouts[teamId] ?? 0, tier };
});

/** 取り消しボタンで外すチップ。この端末が最後に置いた1枚。 */
export const lastChip = atom((get): Bet | null => {
  if (!get(table).open) return null;
  const undo = get(undoing);
  return get(bets).findLast((bet) => bet.memberId === get(myId) && !undo.has(bet.opId)) ?? null;
});

/** 設計の 6.6。局面から出す画面を決める。 */
export const screen = atom((get): Screen | null => {
  switch (get(stage)) {
    case undefined:
      return null;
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

// ---- 操作 ----

// 同じ文や同じカードでも出し直せるよう、知らせと却下に番号を付ける
let serial = 0;
function nextSerial(): number {
  serial += 1;
  return serial;
}
const notify = atom(null, (_get, set, text: string) => set(notice, { id: nextSerial(), text }));

/** いまのサーバーの時計。端末の時計を `clockOffset` で直す。 */
export const serverNow = (offset: number): number => Date.now() + offset;

/** 端末の時計で締切時刻を過ぎた。サーバーの締め切りが届く前でもタップを受け付けない（要件の例外12）。 */
const pastDeadline = (get: Getter) => {
  const at = get(deadline);
  return typeof at === "number" && serverNow(get(clockOffset)) >= at;
};

/**
 * つなぎ直す前と同じ曲（デモなら同じ練習）の賭けの途中か。デモは練習の最中のまま、本番は同じ曲で受付中か締め切ったあと。
 */
const sameTable = (before: RoomView, after: RoomView) =>
  before.demo || after.demo
    ? before.demo?.phase === "practicing" && after.demo?.phase === "practicing"
    : before.songId === after.songId &&
      before.played === after.played &&
      (after.phase === "betting" || after.phase === "locked");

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
  // 同じチップの知らせが2回届いても、2枚にはしない
  const next = (list: Bet[]) =>
    op.kind === "undo"
      ? list.filter((bet) => bet.opId !== op.target)
      : list.some((bet) => bet.opId === op.bet.opId)
        ? list
        : [...list, op.bet];
  if (!demo) {
    const updated = view.teams.map((team) => (team.id === teamId ? { ...team, coins } : team));
    return { ...view, bets: next(view.bets), teams: updated };
  }
  if (!view.demo) return view;
  return {
    ...view,
    demo: { ...view.demo, bets: next(view.demo.bets), coins: { ...view.demo.coins, [teamId]: coins } },
  };
}

/** サーバーから届いたメッセージを入れる。 */
// 届くメッセージの種類（ServerMessage）ごとの switch で、分かれ道の数はメッセージと局面の数で決まる。種類ごとに関数へ分けると、
// 局面と返事待ちのチップを読んで書く順番が1か所で追えなくなる
// oxlint-disable-next-line eslint/complexity
export const receive = atom(null, (get, set, message: ServerMessage) => {
  const settle = (opId: string) =>
    set(pendingOps, (ops) => (ops.some((op) => op.opId === opId) ? ops.filter((op) => op.opId !== opId) : ops));
  switch (message.type) {
    case "room.data":
      set(data, message.datasets);
      break;
    case "room.snapshot": {
      const { view } = message;
      const before = get(snapshot);
      if (before && stageOf(before) !== stageOf(view)) set(returned, []);
      // つないだ直後の局面が正。同じ曲の賭けの途中なら、入っていない返事待ちは届いていないので、手元へ戻す
      // （曲が進んでいたら、届いて精算まで済んだかもしれないので戻さない）。
      // 司会者の操作の返事も、切れたあいだに失われたので待たない
      if (!get(live)) {
        if (before && sameTable(before, view)) {
          const kept = new Set([...view.bets, ...(view.demo?.bets ?? [])].map((bet) => bet.opId));
          const lost = get(pendingOps).flatMap((op) => (op.kind === "place" && !kept.has(op.opId) ? [op] : []));
          if (lost.length > 0) set(returned, (prev) => [...prev, ...lost]);
        }
        set(pendingOps, []);
        if (get(adminBusy)) set(adminRequest, { status: "idle" });
      }
      // 局面が進んだら、開いていた確認ダイアログを閉じる
      if (before?.version !== message.view.version && get(confirm)) set(adminRequest, { status: "idle" });
      // 開示の演出は、その曲の開示を初めて受けたときに始める。デモから戻ったときや読み込み直しでは繰り返さず、
      // 結果の画面のあいだにつなぎ直しても止めない
      if (view.phase !== "revealed" || view.demo) set(fanfareRound, null);
      else if (before && (before.phase !== "revealed" || before.played !== view.played)) set(fanfareRound, view.played);
      // 最終結果の演出も同じ。閉じたとき（finished から closed）には出し直さない
      if (view.phase === "finished" && before && before.phase !== "finished") set(finale, true);
      else if (view.phase !== "finished" && view.phase !== "closed") set(finale, false);
      set(rejection, null);
      set(snapshot, message.view);
      set(clockOffset, message.serverNow - Date.now());
      set(connection, "live");
      break;
    }
    case "bet.applied": {
      const view = get(snapshot);
      if (view) set(snapshot, applyBet(view, message));
      settle(message.op.kind === "place" ? message.op.bet.opId : message.op.opId);
      break;
    }
    case "bet.rejected": {
      const op = get(pendingOps).find((each) => each.opId === message.opId);
      if (op?.kind === "place") {
        set(rejection, { id: nextSerial(), wordId: op.wordId });
        set(returned, (prev) => [...prev, op]);
      }
      settle(message.opId);
      // 本人あての返事は同じ参加証のすべての接続に届く。ほかのタブで送った操作の却下は、ここでは知らせない
      if (op) set(notify, BET_REJECTED[message.reason]);
      break;
    }
    case "admin.accepted":
      if (get(adminBusy)) set(adminRequest, { status: "idle" });
      break;
    case "admin.rejected":
      // 賭けと同じく、この端末で返事を待っていなければ、ほかのタブで押した分なので知らせない
      if (!get(adminBusy)) break;
      set(adminRequest, { status: "idle" });
      set(notify, message.reason === "stale" ? "ほかの人が先に進めました" : "いまはその操作ができません");
      break;
  }
});

/** 選んでいるチップを、そのワードに1枚置く。返事を待たずに積んで見せる。置いたチップを返す（置けなければ null）。 */
export const placeBet = atom(null, (get, set, wordId: string) => {
  if (!get(canBet) || pastDeadline(get)) return null;
  const amount = get(selectedChip);
  if (amount > get(spendable)) {
    set(rejection, { id: nextSerial(), wordId });
    set(notify, BET_REJECTED.insufficient);
    return null;
  }
  const opId = crypto.randomUUID();
  set(pendingOps, (ops) => [...ops, { kind: "place", opId, wordId, amount }]);
  get(outbox).post({ type: "bet.place", opId, wordId, amount });
  return { opId, amount };
});

/** この端末が最後に置いたチップを1枚外す。外したチップを返す（外せなければ null）。 */
export const undoLast = atom(null, (get, set) => {
  const target = get(lastChip);
  if (!target || !get(canBet) || pastDeadline(get)) return null;
  const opId = crypto.randomUUID();
  set(pendingOps, (ops) => [...ops, { kind: "undo", opId, target: target.opId }]);
  get(outbox).post({ type: "bet.undo", opId, target: target.opId });
  return target;
});

/** ロビーでニックネームやチームを変える。 */
export const updateMember = atom(null, (get, _set, change: { nickname?: string; teamId?: string }) =>
  get(outbox).post({ type: "member.update", ...change }),
);

/**
 * 司会者の操作を送る。版番号を付けるので、2人が同時に押しても片方だけが通る。
 * 前の操作の返事を待っているあいだと、つながっていないあいだは送らない。
 */
export const admin = atom(null, (get, set, action: AdminAction) => {
  const expectedVersion = get(version);
  if (expectedVersion === undefined || !get(live) || get(adminBusy)) return;
  set(adminRequest, { status: "sending", action });
  get(outbox).post({ type: "admin", expectedVersion, action });
});

/** 確認ダイアログを挟む大事な操作と、そこで聞くこと。 */
export const CONFIRM_QUESTION: Partial<Record<AdminAction["kind"], string>> = {
  reveal: "答えを開示しますか？",
  final: "最終結果へ進みますか？",
  end: "ゲームを終了して、最終結果を出しますか？",
  playAgain: "いまの結果を消して、同じメンバーでもう一度遊びますか？",
  close: "ルームを閉じますか？",
};
/** 確認する操作のうち、司会者モードの「取り消し」で戻せないもの。 */
export const NO_UNDO: ReadonlySet<AdminAction["kind"]> = new Set(["playAgain", "close"]);

/** 大事な操作は確認ダイアログを挟み、ほかはそのまま送る。返事を待っているあいだは何もしない。 */
export const requestAdmin = atom(null, (get, set, action: AdminAction) => {
  if (get(adminBusy)) return;
  if (CONFIRM_QUESTION[action.kind]) set(adminRequest, { status: "confirming", action });
  else set(admin, action);
});

/** 確認ダイアログを閉じる（やめる）。 */
export const cancelAdmin = atom(null, (get, set) => {
  if (get(confirm)) set(adminRequest, { status: "idle" });
});
