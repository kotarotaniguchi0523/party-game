/**
 * 端末の状態はすべてここに置く。使う側は `import * as atoms from "…/client/atoms"` で読み込み、
 * `atoms.snapshot` や `atoms.cardStack(wordId)` のように書く。atom をほかのファイルに作らない。
 *
 * store はルームごとに作る。サーバーから届いたメッセージは `atoms.receive` に渡し、
 * 画面からの操作は `atoms.placeBet`、`atoms.undoLast`、`atoms.requestAdmin` などに渡す。
 */
import { atom } from "jotai/vanilla";
import type { Getter, Setter } from "jotai/vanilla";
import { atomWithReducer, selectAtom } from "jotai/vanilla/utils";
import { atomFamily } from "jotai-family";
import { boardOf, datasetOf, songOf } from "../shared/dataset";
import { layoutPile } from "./chip-layout";
import { applyBet, settlesTeam, withPending } from "./view-update";
import type { TeamRequest } from "./view-update";
import type { Dataset } from "../shared/dataset";
import { DEMO_DATASET, DEMO_SONG } from "../shared/demo";
import { ranking as rank, settleRound } from "../shared/payout";
import { isDemoStage } from "../shared/protocol";
import type { AdminAction, Bet, ClientMessage, Phase, RoomView, ServerMessage, Stage } from "../shared/protocol";
import { canRemoveLastTeam, CHIPS, hasPlayers } from "../shared/rules";
import type { Chip } from "../shared/rules";

/** 設計の 6.3。参加証を持ってルームの画面に入ったあとの状態だけを持つ。 */
type Connection = "connecting" | "syncing" | "live" | "reconnecting" | "refused" | "unreachable";
/** 送ったが、まだ返事が来ていない操作。 */
type PendingOp = PlaceOp | { kind: "undo"; opId: string; target: string };
/** 送ったが、まだ返事が来ていない置いたチップ。 */
type PlaceOp = { kind: "place"; opId: string; wordId: string; amount: Chip };
/** カードに積んで見せるチップ1枚。`pending` は返事待ち（置いた直後か、取り消し中）。 */
type StackChip = { opId: string; wordId: string; teamId: string; amount: number; pending: boolean };
/** 局面から決める画面（設計の 6.6）。 */
export type Screen = "lobby" | "board" | "roundResult" | "final";
/**
 * 司会者の操作の流れ。確認ダイアログで聞いている（confirming）か、送って返事を待っている（sending）。
 * `removing` はチームの削減を送ったときに外す最後のチームの ID（返事を待たずに外して見せる）。ほかの操作では null。
 */
type AdminRequest =
  | { status: "idle" }
  | { status: "confirming"; action: AdminAction }
  | { status: "sending"; action: AdminAction; removing: string | null };
/**
 * 端末の時計。`read` はいまの時刻（ミリ秒）、`repeat` は `ms` ミリ秒ごとに `tick` を呼ぶタイマー（返す関数で止める）。
 * 本番は Date.now と setInterval。テストは偽の時計に替える。
 */
type Clock = { read: () => number; repeat: (ms: number, tick: () => void) => () => void };
/** 返事待ちの操作の列に起きること。送った、返事が届いた（受け付けたか断られた）、つなぎ直して返事が失われた。 */
type PendingEvent = { type: "sent"; op: PendingOp } | { type: "settled"; opId: string } | { type: "lost" };
/** 司会者の操作の流れに起きること。 */
type AdminEvent =
  /** 確認ダイアログで聞く。 */
  | { type: "ask"; action: AdminAction }
  /** 送った。 */
  | { type: "send"; action: AdminAction; removing: string | null }
  /** 確認ダイアログでやめた。局面が進んだ（開いていた確認ダイアログを閉じる）。 */
  | { type: "cancel" }
  /** 返事が届いた（受け付けたか断った）か、つなぎ直して返事が失われた。 */
  | { type: "settled" };
/** 演出の段階（要件の「演出の仕様」）。 */
export type WinTier = "none" | "small" | "medium" | "large" | "jackpot";

// ---- 移り変わり（reducer） ----

/**
 * 返事待ちの操作の列。送ったら後ろに足し、返事が届いたらその操作だけを外す（ない操作の返事では列を変えない）。
 * つなぎ直したら返事は届かないので空にする。
 */
export function trackPending(ops: readonly PendingOp[], event: PendingEvent): readonly PendingOp[] {
  switch (event.type) {
    case "sent":
      return [...ops, event.op];
    case "settled":
      return ops.some((op) => op.opId === event.opId) ? ops.filter((op) => op.opId !== event.opId) : ops;
    case "lost":
      return [];
  }
}

const IDLE: AdminRequest = { status: "idle" };
/**
 * 司会者の操作の流れ。返事を待っているあいだは、聞くことも送ることもしない。確認ダイアログを閉じるのは聞いているときだけ、
 * 返事待ちを終えるのは待っているときだけ（ほかのときは前と同じ値を返す）。
 */
export function adminFlow(state: AdminRequest, event: AdminEvent): AdminRequest {
  switch (event.type) {
    case "ask":
      return state.status === "sending" ? state : { status: "confirming", action: event.action };
    case "send":
      return state.status === "sending" ? state : { status: "sending", action: event.action, removing: event.removing };
    case "cancel":
      return state.status === "confirming" ? IDLE : state;
    case "settled":
      return state.status === "sending" ? IDLE : state;
  }
}

// ---- 元の値 ----

/** ルームが使うデータセット。つないだときにルームから届く（答えは抜いてある）。 */
export const data = atom<readonly Dataset[]>([]);
/** サーバーが送った局面。 */
export const snapshot = atom<RoomView | null>(null);
/** この端末のメンバー。参加証から、store を作るときに入れる。 */
export const myId = atom<string | null>(null);
/** 端末の時計。時計のずれ、締め切り、残り時間はこれで読む。 */
export const clock = atom<Clock>({
  read: () => Date.now(),
  repeat: (ms, tick) => {
    const id = setInterval(tick, ms);
    return () => clearInterval(id);
  },
});
/** サーバーの時計 − 端末の時計（ミリ秒）。 */
export const clockOffset = atom(0);
export const connection = atom<Connection>("connecting");
export const selectedChip = atom<Chip>(CHIPS[0]);
/** 送ったが、まだ返事が来ていない操作（trackPending で書き換える）。 */
export const pendingOps = atomWithReducer<readonly PendingOp[], PendingEvent>([], trackPending);
/**
 * 司会者モードをオンにしようとしたら、ほかの人（いまの司会者 `host`）がオンにしていた。代わるかを聞いているあいだだけ立つ。
 * `host.busy` はその司会者を載せた局面のあとに届くので、誰に代わるかは `host` で分かる。
 */
export const hostBusy = atom(false);
/**
 * この端末で司会者モードのオン（true）かオフ（false）を送って、まだそうなっていない。メニューのスイッチは返事を待たずに
 * この値を見せる。局面でそうなったか、`host.busy` が届いたか、つなぎ直したら下ろす（ほかの人の局面が先に届いても待つ）。
 * `host.busy` は同じ参加証のすべての接続に届くので、代わるかを聞くのは、オンを送って待っている端末だけにする。
 */
const hostWant = atom<boolean | null>(null);
/**
 * この端末で送ったチームの変更（null はどのチームにも入らない）で、まだ局面に届いていないもの。返事を待たずに画面に重ねる。
 * 局面でそのチームに入ったか、そのチームがなくなったか、ロビーを離れたか（どちらもサーバーが断る）、つなぎ直したら下ろす。
 */
const teamRequest = atom<TeamRequest | null>(null);
/** 司会者の操作（adminFlow で書き換える）。確認ダイアログ、返事待ち、送れるかはここから出す。 */
const adminRequest = atomWithReducer<AdminRequest, AdminEvent>(IDLE, adminFlow);
/** 画面の上に短く出す知らせ。同じ文でも出し直せるよう番号を付ける。 */
export const notice = atom<{ id: number; text: string } | null>(null);
/** 却下されたチップを置こうとしたカード。カードを揺らすのに使う。 */
const rejection = atom<{ id: number; wordId: string } | null>(null);
/**
 * 却下されたか、つなぎ直しで届いていなかった自分のチップ。カードから手元へ飛ばして戻す。
 * 1回だけの知らせで、飛ばす側（session.ts）が受けたら空にする。局面が変わったときも空にする（もうカードの上にない）。
 */
export const returned = atom<readonly PlaceOp[]>([]);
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

/** 画面に出す局面。届いた局面（`snapshot`）に、返事待ちの変更を重ねたもの（withPending）。 */
const displayed = atom((get) => {
  const view = get(snapshot);
  if (!view) return null;
  const request = get(adminRequest);
  const removing = request.status === "sending" ? request.removing : null;
  return withPending(view, get(myId), get(teamRequest), removing);
});

/**
 * 局面の1項目。賭けが届いても変わらない項目だけを読む画面は、描き直さない。返事待ちの変更を重ねた値（`displayed`）を読む。
 * `snapshot` が届く前は undefined（画面は届いてから描くので、使う側で `!` を付けてよい）。
 */
const field = <K extends keyof RoomView>(key: K) => atom((get) => get(displayed)?.[key]);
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
/** 最終結果（最高配当、1ラウンドでいちばん増えたチーム）。最終結果に進んでから。 */
export const final = field("final");
/** 設定の曲数。 */
export const songCount = atom((get) => get(settings)?.songCount);
/** チームに入っているメンバーが1人もいない（開始できない。司会だけの人では遊べない）。 */
export const noMembers = atom((get) => !hasPlayers(get(members) ?? []));
/** いま司会者モードをオンにしているメンバー（ルームに1人だけ）。 */
export const hostId = atom((get) => get(snapshot)?.hostId ?? null);
/** この端末が司会者モードか。オン・オフはサーバーが持ち、ルームに1人だけ（つなぎ直してもオンのまま）。 */
export const hostMode = atom((get) => get(hostId) !== null && get(hostId) === get(myId));
/** メニューの司会者モードのスイッチ。送ったオン・オフの返事を待つあいだは、送った値を見せる（司会の操作はサーバーの値で出す）。 */
export const hostSwitch = atom((get) => get(hostWant) ?? get(hostMode));
/** いまの司会者（自分のほかに司会者がいれば、その人）。 */
export const host = atom((get) => get(members)?.find((member) => member.id === get(hostId)) ?? null);
/** 開示した曲の正解ワード。revealed のときだけ。 */
const answers = field("answers");
/** いまの局面。デモを開いているあいだはデモの局面（practicing、practiceRevealed）。 */
export const stageOf = (view: RoomView): Stage => view.demo?.phase ?? view.phase;
export const stage = atom((get) => {
  const view = get(snapshot);
  return view ? stageOf(view) : undefined;
});
/** 結果の画面を出す局面（本番の開示。デモを開いていない）。 */
const showsRoundResult = (view: RoomView) => view.phase === "revealed" && view.demo === null;

/** 曲を待っているか、曲の途中の局面。開示まで済んだ曲の数に、次の曲かいまの曲を足して数える。 */
const IN_ROUND: ReadonlySet<Phase | undefined> = new Set(["waiting", "titleShown", "betting", "locked"]);
/** 画面に出すラウンドの番号（1から）。曲を待っているあいだと曲の途中は、次の曲かいまの曲を数え、設定の曲数で止める。 */
export const round = atom((get) => {
  const next = IN_ROUND.has(get(phase)) ? 1 : 0;
  return Math.min((get(played) ?? 0) + next, get(songCount) ?? 0);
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
 * 答え合わせに使う曲。デモの開示では練習の曲（答えを持っている）。本番の曲の答えは端末のデータセットにないので、
 * 本番の開示では開示の局面に載った正解ワードを入れる。開示の前は null。
 */
const answeredSong = atom((get) => {
  const { song } = get(tune);
  const revealed = get(answers);
  switch (get(stage)) {
    case "practiceRevealed":
      return song;
    case "revealed":
      return song && revealed ? { ...song, answers: revealed } : null;
    default:
      return null;
  }
});
/** 開示の結果。賭けと曲から決まるので、開示のあと（デモの開示も）に端末で出す。開示の前は null。 */
export const result = atom((get) => {
  const { dataset } = get(tune);
  const song = get(answeredSong);
  return dataset && song ? settleRound(get(bets), dataset, song) : null;
});

/** チームと、いま使える残高。デモ中は練習用の残高になる。 */
const teams = atom((get) => {
  const view = get(displayed);
  if (!view) return [];
  const demoCoins = view.demo?.coins;
  return demoCoins ? view.teams.map((team) => ({ ...team, coins: demoCoins[team.id] ?? 0 })) : view.teams;
});

/** チームの並び順（チームの色を決める）。チームが増えたときだけ変わる。 */
export const teamIds = selectAtom(
  displayed,
  (view) => view?.teams.map((team) => team.id) ?? [],
  (a, b) => a.join(",") === b.join(","),
);

export const me = atom((get) => get(members)?.find((member) => member.id === get(myId)) ?? null);
/** 自分のチームの ID。メンバーでないか、どのチームにも入っていなければ undefined。ニックネームが変わっても変わらない。 */
export const myTeamId = atom((get) => get(me)?.teamId ?? undefined);
export const myTeam = atom((get) => get(teams).find((team) => team.id === get(myTeamId)) ?? null);
/**
 * 順位表。メンバーのいないチームは載せない。`color` はチームの色の番号（全チームの並び順）、`mine` は自チームの行。
 */
export const ranking = atom((get) => {
  const all = get(teams);
  const joined = new Set(get(members)?.map((member) => member.teamId));
  const mine = get(myTeamId);
  return rank(all.filter((team) => joined.has(team.id))).map((entry) => ({
    ...entry,
    color: all.indexOf(entry.team),
    mine: entry.team.id === mine,
  }));
});
/** 順位表の自チームの行。チームのない端末では null。 */
export const myStanding = atom((get) => get(ranking).find((entry) => entry.mine) ?? null);
/** 自チームの色の番号（全チームの並び順）。チームのない端末では undefined。 */
export const myColor = atom((get) => get(myStanding)?.color);
/** 1位のチーム（同点ならみな）。 */
export const winners = atom((get) => get(ranking).filter((entry) => entry.rank === 1));
/** そのチームのメンバー（参加した順）。ロビーのチームの欄が読む。 */
export const teamMembers = atomFamily((teamId: string) =>
  atom((get) => (get(members) ?? []).filter((member) => member.teamId === teamId)),
);
/** 最後のチームを外せるか。下限より多く、最後のチームに誰もいないとき（サーバーも同じ条件で断る）。 */
export const canRemoveTeam = atom((get) =>
  canRemoveLastTeam({ teams: get(roomTeams) ?? [], members: get(members) ?? [] }),
);
/** どのチームにも入っていないメンバー（参加した順）。ロビーで別の欄に並べる。 */
export const teamlessMembers = atom((get) => (get(members) ?? []).filter((member) => member.teamId === null));

/**
 * 最終結果の最高配当を、ワードごとにまとめたもの。同点のチームはみな、サーバーが送った並び（ワードはデータセットの並び、
 * 同じワードはチームの並び順）で出す。最終結果でなければ空。データセットがまだ届いていなければ、ワードの文字は ID。
 */
export const bestHits = atom((get) => {
  const all = get(teams);
  const byWord = Map.groupBy(get(final)?.bestHits ?? [], (hit) => hit.wordId);
  return [...byWord].map(([wordId, hits]) => {
    // ワードの文字とオッズは、そのワードの最初の行から取る
    const first = hits[0]!;
    const word = datasetOf(get(data), first.artistId)?.words.find((each) => each.id === wordId);
    return {
      wordId,
      text: word?.text ?? wordId,
      odds: first.odds,
      teams: hits.flatMap((hit) => all.filter((team) => team.id === hit.teamId).map((team) => team.name)),
    };
  });
});

/** いまの盤面に並べるワード。曲が変わったときだけ作り直す。 */
export const board = atom((get) => {
  const { dataset, song } = get(tune);
  return dataset && song ? boardOf(dataset, song) : [];
});
/** 盤面のワードのうち、開示した曲で当たったもの（盤面の並び）。開示の前は空。 */
export const hitWords = atom((get) => {
  const opened = new Set(get(result)?.answers);
  return get(board).filter((word) => opened.has(word.id));
});
/** そのカードが開示で何番目に開くか（当たりの並びの番号）。外れは -1、開示の前は undefined。 */
export const cardOrder = atomFamily((wordId: string) => atom((get) => get(result)?.answers.indexOf(wordId)));

/** 自チームの残高から、返事待ちのチップを引いた額。 */
export const spendable = atom((get) => {
  const placing = get(pendingOps).filter((op): op is PlaceOp => op.kind === "place");
  return (get(myTeam)?.coins ?? 0) - placing.reduce((sum, op) => sum + op.amount, 0);
});

/** つながっていて、操作を送れる。 */
export const live = atom((get) => get(connection) === "live");
/** どのチームにも入っていないメンバー（司会だけをする人）。賭けはできない。 */
export const teamless = atom((get) => get(me)?.teamId === null);
/**
 * 自分のチップを外せる。チームは見ないので、チームを抜ける前（ロビーのデモ）に置いたチップも外せる（サーバーと同じ）。
 */
export const canUndo = atom((get) => get(live) && get(table).open && get(me) !== null);
export const canBet = atom((get) => get(canUndo) && get(myTeamId) !== undefined);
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
  return view !== null && showsRoundResult(view) && view.played === get(fanfareRound);
});

/** 残り時間を数え直す間隔（ミリ秒）。秒が変わったのを、遅くともこれだけで見せる。 */
const TICK_MS = 200;
/** 時計の刻み。読む画面があるあいだだけ TICK_MS ごとに新しい印に替え、時刻から作る値を作り直させる。 */
const tick = atom<object>({});
const ticking = atom(
  (get) => get(tick),
  (get, set) => {
    const stop = get(clock).repeat(TICK_MS, () => set(tick, {}));
    return () => {
      stop();
      // 読む画面がないあいだは刻まない。次に読むときに時計を読み直すよう、外すときに印を替えておく
      set(tick, {});
    };
  },
);
ticking.onMount = (start) => start();

/**
 * 締切時刻までの残り秒（切り上げ）。サーバーの時計とのずれを直して端末の時計で数える。読む画面があるあいだだけ
 * TICK_MS ごとに数え直し、秒が変わったときだけ変わる。締切時刻がなければ null。
 */
export const remaining = atom((get) => {
  get(ticking);
  const at = get(deadline);
  if (typeof at !== "number") return null;
  return Math.max(0, Math.ceil((at - get(clock).read() - get(clockOffset)) / 1000));
});

/** 取り消しを送って、返事を待っているチップ。 */
const undoing = atom((get) => new Set(get(pendingOps).flatMap((op) => (op.kind === "undo" ? [op.target] : []))));

const chips = atom((get): StackChip[] => {
  const pending = get(pendingOps);
  const undo = get(undoing);
  const mine = get(myTeamId) ?? "";
  return [
    ...get(bets).map(({ opId, wordId, teamId, amount }) => ({ opId, wordId, teamId, amount, pending: undo.has(opId) })),
    ...pending.flatMap((op) => (op.kind === "place" ? [{ ...op, teamId: mine, pending: true }] : [])),
  ];
});

/** カードごとに分けたチップ。 */
const chipsByWord = atom((get) => Map.groupBy(get(chips), (chip) => chip.wordId));

const NO_CHIPS: StackChip[] = [];
const sameChips = (a: StackChip[], b: StackChip[]) =>
  a.length === b.length && a.every((chip, i) => chip.opId === b[i]!.opId && chip.pending === b[i]!.pending);

/** そのカードに積むチップ（全チームの確定分と、自分の返事待ちの分）。変わったカードだけが描き直される。 */
export const cardStack = atomFamily((wordId: string) =>
  selectAtom(chipsByWord, (byWord) => byWord.get(wordId) ?? NO_CHIPS, sameChips),
);

/** そのカードで却下された印。変わったらカードを揺らす。ほかのカードの却下では変わらない。 */
export const cardRejection = atomFamily((wordId: string) =>
  atom((get) => {
    const rejected = get(rejection);
    return rejected?.wordId === wordId ? rejected.id : null;
  }),
);

/**
 * そのカードの山の置き方（chip-layout.ts の layoutPile）。自チームの次のチップが積まれる場所の目印も置く。
 * 積むチップかチームの並びか自チームが変わったときだけ作り直す。
 */
export const cardPile = atomFamily((wordId: string) =>
  atom((get) => layoutPile(get(cardStack(wordId)), get(teamIds), get(myTeamId))),
);

/** このラウンドで自チームが賭けた額（返事待ちを含む）。 */
export const myStake = atom((get) => {
  const teamId = get(myTeamId);
  const mine = get(chips).filter((chip) => chip.teamId === teamId);
  return mine.reduce((sum, chip) => sum + chip.amount, 0);
});

/** 増やしたコインの額から決める演出の段階（大穴のほか）。 */
function tierOf(coins: number): WinTier {
  if (coins >= 1000) return "large";
  if (coins >= 300) return "medium";
  return coins > 0 ? "small" : "none";
}

/**
 * 開示した曲で自チームが増やしたコイン（賭けた分を引いた差し引き）と、演出の段階。増えていなければ演出はしない。大穴は盤面でいちばん高いオッズのワードを当てたとき。
 * `paid` は開示で残高に足された額（賭けた分を含む）。上の帯の残高をここから数え上げる。
 */
export const myWin = atom((get): { coins: number; paid: number; tier: WinTier } | null => {
  const settled = get(result);
  const words = get(board);
  const teamId = get(myTeamId);
  if (!settled || words.length === 0 || !teamId) return null;
  const coins = Math.max(0, settled.deltas[teamId] ?? 0);
  // いちばん高いオッズのワードが複数あれば、そのどれを当てても大穴
  const top = Math.max(...words.map((word) => word.odds));
  const tops = new Set(words.filter((word) => word.odds === top).map((word) => word.id));
  const hitIds = new Set(settled.answers);
  const jackpot =
    coins > 0 && get(bets).some((bet) => bet.teamId === teamId && tops.has(bet.wordId) && hitIds.has(bet.wordId));
  return { coins, paid: settled.payouts[teamId] ?? 0, tier: jackpot ? "jackpot" : tierOf(coins) };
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

/** いまのサーバーの時計。端末の時計（Date.now）を `clockOffset` で直す。 */
export const serverNow = (offset: number): number => Date.now() + offset;

/** 端末の時計で締切時刻を過ぎた。サーバーの締め切りが届く前でもタップを受け付けない（要件の例外12）。 */
const pastDeadline = (get: Getter) => {
  const at = get(deadline);
  return typeof at === "number" && get(clock).read() + get(clockOffset) >= at;
};
/** いまはタップ（チップを置く、外す）を受け付けない。賭けられないか、端末の時計で締切時刻を過ぎた。 */
const tapsClosed = (get: Getter) => !get(canBet) || pastDeadline(get);

/**
 * つなぎ直す前と同じ曲（デモなら同じ練習）の賭けの途中か。デモは練習の最中のまま、本番は同じ曲で受付中か締め切ったあと。
 */
const sameTable = (before: RoomView, after: RoomView) =>
  before.demo || after.demo
    ? before.demo?.phase === "practicing" && after.demo?.phase === "practicing"
    : before.songId === after.songId &&
      before.played === after.played &&
      (after.phase === "betting" || after.phase === "locked");

/**
 * つないだ直後の局面に入っていない、返事待ちの置いたチップ（届いていない）。つなぎ直す前と同じ曲の賭けの途中のときだけ数える
 * （曲が進んでいたら、届いて精算まで済んだかもしれない）。
 */
function undelivered(before: RoomView | null, view: RoomView, ops: readonly PendingOp[]): PlaceOp[] {
  const resumed = before !== null && sameTable(before, view);
  const kept = new Set([...view.bets, ...(view.demo?.bets ?? [])].map((bet) => bet.opId));
  return resumed ? ops.filter((op): op is PlaceOp => op.kind === "place" && !kept.has(op.opId)) : [];
}

/**
 * 開示の演出を出す曲（fanfareRound）の次の値。その曲の開示を初めて受けたときに始める。デモから戻ったときや読み込み直し
 * （前の局面がない）では始めず、結果の画面のあいだにつなぎ直しても止めない。結果の画面を離れたら（デモを開いたときも）やめる。
 */
function nextFanfare(before: RoomView | null, view: RoomView, current: number | null): number | null {
  const firstReveal = before !== null && (before.phase !== "revealed" || before.played !== view.played);
  if (showsRoundResult(view)) return firstReveal ? view.played : current;
  return null;
}

/**
 * 最終結果の演出を出すか（finale）の次の値。最終結果に進んだのを受けたら立て、最終結果の画面（finished、closed）を離れたら
 * 下ろす。読み込み直し（前の局面がない）と、閉じたとき（finished から closed）には立て直さない。
 */
function nextFinale(before: RoomView | null, view: RoomView, shown: boolean): boolean {
  switch (view.phase) {
    case "finished":
      return shown || (before !== null && before.phase !== "finished");
    case "closed":
      return shown;
    default:
      return false;
  }
}

const BET_REJECTED = {
  insufficient: "コインが足りません",
  closed: "受付は終わりました",
  notYours: "ほかの人のチップは外せません",
  invalid: "賭けられませんでした",
} as const;
const ADMIN_REJECTED = {
  stale: "ほかの人が先に進めました",
  invalid: "いまはその操作ができません",
  notHost: "司会者モードがほかの人に代わりました",
} as const;

/** 局面を入れる。返事待ちと確認ダイアログ、演出、司会者モードを、届いた局面に合わせる。 */
function receiveSnapshot(get: Getter, set: Setter, message: Extract<ServerMessage, { type: "room.snapshot" }>): void {
  const { view } = message;
  const before = get(snapshot);
  if (before && stageOf(before) !== stageOf(view)) set(returned, []);
  // つないだ直後（切れていたあと）の局面が正。届いていない返事待ちのチップは手元へ戻す。
  // 司会者の操作の返事も、切れたあいだに失われたので待たない
  const justConnected = !get(live);
  if (justConnected) {
    const lost = undelivered(before, view, get(pendingOps));
    if (lost.length > 0) set(returned, (prev) => [...prev, ...lost]);
    set(pendingOps, { type: "lost" });
    set(adminRequest, { type: "settled" });
    // 司会者モードとチームの変更の返事（host.busy、局面）も失われたかもしれない。つなぎ直した局面で決まるので、待つのをやめる
    set(hostWant, null);
    set(hostBusy, false);
    set(teamRequest, null);
  }
  // 局面が進んだら、開いていた確認ダイアログを閉じる
  if (before?.version !== view.version) set(adminRequest, { type: "cancel" });
  // 送ったチームの変更は、局面でそうなったか、断られる局面になったら待つのをやめる（ほかの人の局面が先に届いても待つ）
  set(teamRequest, (request) => (request && settlesTeam(view, get(myId), request) ? null : request));
  followHost(get, set, before?.hostId ?? null, view.hostId);
  set(fanfareRound, (current) => nextFanfare(before, view, current));
  set(finale, (shown) => nextFinale(before, view, shown));
  set(rejection, null);
  set(snapshot, message.view);
  set(clockOffset, message.serverNow - get(clock).read());
  set(connection, "live");
}

/** 司会者が代わった（`before` から `after`）ときに、司会者モードを待っていた端末の状態を合わせる。 */
function followHost(get: Getter, set: Setter, before: string | null, after: string | null): void {
  if (before !== after) {
    // 前の司会者の端末で開いていた確認ダイアログを閉じる（代わったあとに押しても断られる）
    set(adminRequest, { type: "cancel" });
    // 代わるかを聞いているあいだに司会者が代わった（オフにした、ほかの人が代わった）ら、聞くのをやめる
    set(hostBusy, false);
  }
  // 送ったオン・オフのとおりになったら、待つのをやめる
  if ((after === get(myId)) === get(hostWant)) set(hostWant, null);
}

/**
 * サーバーから届いたメッセージを入れる。届くメッセージの種類（ServerMessage）ごとの switch にして、局面と返事待ちのチップを
 * 読んで書く順番を1か所で追えるようにする。局面から決める値（届いていないチップ、演出を出すか）は上の関数で決める。
 */
export const receive = atom(null, (get, set, message: ServerMessage) => {
  const settle = (opId: string) => set(pendingOps, { type: "settled", opId });
  switch (message.type) {
    case "room.data":
      set(data, message.datasets);
      break;
    case "room.snapshot":
      receiveSnapshot(get, set, message);
      break;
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
      set(adminRequest, { type: "settled" });
      break;
    case "admin.rejected":
      // 賭けと同じく、知らせるのはこの端末で返事を待っていたときだけ（待っていなければ、ほかのタブで押した分）
      if (get(adminBusy)) {
        set(adminRequest, { type: "settled" });
        set(notify, ADMIN_REJECTED[message.reason]);
      }
      break;
    case "host.busy":
      // 賭けの却下と同じく、ほかのタブでオンにしようとした分は聞かない
      if (get(hostWant) === true) set(hostBusy, true);
      set(hostWant, null);
      break;
  }
});

/** 選んでいるチップを、そのワードに1枚置く。返事を待たずに積んで見せる。置いたチップを返す（置けなければ null）。 */
export const placeBet = atom(null, (get, set, wordId: string) => {
  if (tapsClosed(get)) return null;
  const amount = get(selectedChip);
  if (amount > get(spendable)) {
    set(rejection, { id: nextSerial(), wordId });
    set(notify, BET_REJECTED.insufficient);
    return null;
  }
  const opId = crypto.randomUUID();
  set(pendingOps, { type: "sent", op: { kind: "place", opId, wordId, amount } });
  get(outbox).post({ type: "bet.place", opId, wordId, amount });
  return { opId, amount };
});

/** この端末が最後に置いたチップを1枚外す。外したチップを返す（外せなければ null）。 */
export const undoLast = atom(null, (get, set) => {
  const target = get(lastChip);
  if (target === null || !get(canUndo) || pastDeadline(get)) return null;
  const opId = crypto.randomUUID();
  set(pendingOps, { type: "sent", op: { kind: "undo", opId, target: target.opId } });
  get(outbox).post({ type: "bet.undo", opId, target: target.opId });
  return target;
});

/**
 * ロビーでニックネームやチームを変える。チームの null は、どのチームにも入らない。チームは返事を待たずに画面に重ねる
 * （ニックネームはサーバーが整え、同じチームの同じ名前に番号を付けるので、届いた局面で出す）。
 */
export const updateMember = atom(null, (get, set, change: { nickname?: string; teamId?: string | null }) => {
  if (change.teamId !== undefined) set(teamRequest, { teamId: change.teamId });
  get(outbox).post({ type: "member.update", ...change });
});

/**
 * 司会者モードをオン・オフする。オンにしたとき、ほかの人がオンにしていれば、サーバーが `host.busy` で知らせてくる
 * （`hostBusy` が立つ）。`takeover` で送り直すと、その人から代わる。
 */
export const setHostMode = atom(null, (get, set, on: boolean) => {
  set(hostWant, on);
  get(outbox).post(on ? { type: "host.claim", takeover: false } : { type: "host.release" });
});
/** 司会者を代わる（`hostBusy` で聞いたあと）。返事を待たずに、聞くのをやめる。 */
export const takeOverHost = atom(null, (get, set) => {
  set(hostBusy, false);
  set(hostWant, true);
  get(outbox).post({ type: "host.claim", takeover: true });
});
/** 代わるのをやめる。 */
export const cancelTakeOver = atom(null, (_get, set) => set(hostBusy, false));

/**
 * 司会者の操作を送る。版番号を付けるので、2人が同時に押しても片方だけが通る。
 * 前の操作の返事を待っているあいだと、つながっていないあいだは送らない。
 */
export const admin = atom(null, (get, set, action: AdminAction) => {
  const expectedVersion = get(version);
  if (expectedVersion === undefined || !get(live) || get(adminBusy)) return;
  // チームの削減は、送ったときの最後のチームを外して見せる（局面が届いて減ったあとに、もう1つ外さない）
  const removing = action.kind === "removeTeam" ? (get(snapshot)?.teams.at(-1)?.id ?? null) : null;
  set(adminRequest, { type: "send", action, removing });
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

/**
 * 大事な操作は確認ダイアログを挟み、ほかはそのまま送る。
 * 返事を待っているあいだは、adminFlow も admin も受け付けないので何もおきない。
 */
export const requestAdmin = atom(null, (_get, set, action: AdminAction) => {
  if (CONFIRM_QUESTION[action.kind]) set(adminRequest, { type: "ask", action });
  else set(admin, action);
});

/** 確認ダイアログを閉じる（やめる）。 */
export const cancelAdmin = atom(null, (_get, set) => set(adminRequest, { type: "cancel" }));
