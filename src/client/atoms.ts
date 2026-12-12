/**
 * ルームの状態。参加証を持ってルームの画面に入ったあとの状態だけを持ち、ルームごとに作る store
 * （store.ts の createRoomStore で参加証ごとに作り、Room が RoomStore で配る）に置く。サーバーから届いたメッセージは `atoms.receive` に渡し、画面からの
 * 操作は `atoms.placeBet`、`atoms.undoLast`、`atoms.requestAdmin` などに渡す。
 */
import { ADMIN_REJECTED, BET_REJECTED, betFailure, CONFIRM_QUESTION } from "./messages";
import { personalTotals, refundText, rowsFor, undoTargetOf } from "./bet-details";
import { atom } from "jotai/vanilla";
import type { Atom, Getter, Setter } from "jotai/vanilla";
import { atomWithDefault, atomWithReducer, RESET, selectAtom } from "jotai/vanilla/utils";
import { atomFamily } from "jotai-family";
import { boardOf, datasetOf, songOf } from "../shared/dataset";
import { layoutPile } from "./chip-layout";
import { adminFlow, HOST_IDLE, hostFlow, IDLE, trackPending } from "./flows";
import type { AdminEvent, AdminRequest, HostEvent, HostRequest, PendingEvent, PendingOp, PlaceOp } from "./flows";
import {
  applyBet,
  cardGlowOf,
  keptGlow,
  nextFanfare,
  nextFinale,
  settleTeams,
  showsRoundResult,
  stageOf,
  undelivered,
  watchKey,
  withPending,
} from "./view-update";
import type { TeamRequest } from "./view-update";
import type { Dataset } from "../shared/dataset";
import { DEMO_DATASET, DEMO_SONG } from "../shared/demo";
import { ranking as rank, settleRound } from "../shared/payout";
import { isDemoStage, serverTime } from "../shared/protocol";
import type { AdminAction, Bet, ClientMessage, Phase, RoomView, ServerMessage } from "../shared/protocol";
import { CHIPS, hasPlayers, removeTeamBlock, TITLE_LATER } from "../shared/rules";
import type { Chip } from "../shared/rules";

// ルームの画面の中だけで覚える値（ルームの状態を読まないので device-atoms.ts で作る）。画面からは atoms.xxx で読む
export { finaleSettled, rainedRound, songPick } from "./device-atoms";

/** ルームとのつながりの状態。 */
type Connection = "connecting" | "syncing" | "live" | "reconnecting" | "refused" | "unreachable";
/** カードに積んで見せるチップ1枚。`pending` は返事待ち（置いた直後か、取り消し中）。 */
type StackChip = { opId: string; wordId: string; teamId: string; amount: number; pending: boolean };
/** 局面から決める画面。 */
export type Screen = "lobby" | "board" | "roundResult" | "final";
/**
 * 端末の時計。`read` はいまの時刻（ミリ秒）、`repeat` は `ms` ミリ秒ごとに `tick` を呼ぶタイマー（返す関数で止める）。
 * 本番は Date.now と setInterval。テストは偽の時計に替える。
 */
type Clock = { read: () => number; repeat: (ms: number, tick: () => void) => () => void };
/** 演出の段階（要件の「演出の仕様」）。 */
export type WinTier = "none" | "small" | "medium" | "large" | "jackpot";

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
/** いまのサーバーの時刻（端末の時計に差を足す）。 */
const serverClock = (get: Getter) => get(clock).read() + get(clockOffset);
export const connection = atom<Connection>("connecting");
export const selectedChip = atom<Chip>(CHIPS[0]);
/** 送ったが、まだ返事が来ていない操作（trackPending で書き換える）。 */
export const pendingOps = atomWithReducer<readonly PendingOp[], PendingEvent>([], trackPending);
/** 司会者モードのオン・オフを送ったのに、つなぎ直した局面でそうならなかったときの知らせ。 */
const HOST_NOT_SWITCHED = "司会者モードを切り替えられませんでした";
/** 司会者モードのオン・オフ（hostFlow で書き換える）。スイッチに見せる値と、代わるかを聞くかはここから出す。 */
const hostRequest = atomWithReducer<HostRequest, HostEvent>(HOST_IDLE, hostFlow);
/**
 * この端末で送ったチームの変更（null はどのチームにも入らない）で、まだ局面に届いていないもの（送った順）。
 * 返事を待たずに、局面にあるチームへの最後の変更を画面に重ねる。先頭から settleTeams で下ろし、つなぎ直したら全部下ろす。
 */
const teamRequests = atom<readonly TeamRequest[]>([]);
/** 司会者の操作（adminFlow で書き換える）。確認ダイアログ、返事待ち、送れるかはここから出す。 */
const adminRequest = atomWithReducer<AdminRequest, AdminEvent>(IDLE, adminFlow);
/** 画面の上に短く出す知らせ。同じ文でも出し直せるよう番号を付ける。 */
export const notice = atom<{ id: number; text: string } | null>(null);
/** 却下されたチップを置こうとしたカード。カードを揺らすのに使う。 */
const rejection = atom<{ id: number; wordId: string } | null>(null);
/**
 * 取り消しが確定したか、却下されたか、つなぎ直しで届いていなかった自分のチップ。カードから手元へ飛ばして戻す。
 * 1回だけの知らせで、飛ばす側（session.ts）が受けたら空にする。局面が変わったときも空にする（もうカードの上にない）。
 */
export const returned = atom<readonly (PlaceOp | Bet)[]>([]);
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
  return withPending(view, get(myId), get(teamRequests), removing);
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
/** 最終結果（最高配当、1ラウンド最大獲得）。最終結果に進んでから。 */
export const final = field("final");
/** 設定の曲数。 */
export const songCount = atom((get) => get(settings)?.songCount);
/** チームに入っているメンバーが1人もいない（開始できない。司会だけの人では遊べない）。 */
export const noMembers = atom((get) => !hasPlayers(get(members) ?? []));
/** いま司会者モードをオンにしているメンバー（ルームに1人だけ）。 */
export const hostId = atom((get) => get(snapshot)?.hostId ?? null);
/** 司会者 `host` がこの端末のメンバー `me` か（どちらも決まっていなければ違う）。 */
const isMe = (host: string | null, me: string | null): boolean => host !== null && host === me;
/** この端末が司会者モードか。オン・オフはサーバーが持ち、ルームに1人だけ（つなぎ直してもオンのまま）。 */
export const hostMode = atom((get) => isMe(get(hostId), get(myId)));
/** メニューの司会者モードのスイッチ。返事を待つあいだは送った値を見せる。 */
export const hostSwitch = atom((get) => {
  const request = get(hostRequest);
  return request.status === "sending" ? request.on : get(hostMode);
});
/** ほかの人が司会者で、代わるかを聞いている（相手は `host`）。 */
export const hostBusy = atom((get) => get(hostRequest).status === "asking");
/** いまの司会者（自分のほかに司会者がいれば、その人）。 */
export const host = atom((get) => get(members)?.find((member) => member.id === get(hostId)) ?? null);
/** `source` が null でないあいだはその値で、null になったら最後の値のまま（閉じる動きのあいだも同じものを出す）。 */
const lastShown = <Value>(source: Atom<Value | null>) =>
  selectAtom(source, (now, shown: Value | null = null) => now ?? shown);
/** 司会者が分からないときの呼び方。 */
export const HOST_UNKNOWN = "他の人";
/** 代わるかを聞いたときの司会者の名前。閉じる動きのあいだも変えない。 */
export const askedHostName = lastShown(atom((get) => (get(hostBusy) ? (get(host)?.nickname ?? HOST_UNKNOWN) : null)));
/** 開示した曲の正解ワード。revealed のときだけ。 */
const answers = field("answers");
/** いまの局面。デモを開いているあいだはデモの局面（practicing、practiceRevealed）。 */
export const stage = atom((get) => {
  const view = get(snapshot);
  return view ? stageOf(view) : undefined;
});
/** 司会者のシート（S5）が開いているか。書くと開く、閉じる。見る局面に進んだら receiveSnapshot が閉じる。 */
export const hostSheetOpen = atom(false);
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
const bets = atom((get) => (get(snapshot)?.demo ?? get(snapshot))?.bets ?? NO_BETS);
/** 答え合わせに使う曲。答えは開示の局面の正解ワードを入れる。開示の前は null。 */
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
/** 最後のチームを外せない訳（rules.ts の removeTeamBlock。サーバーも同じ条件で断る）。外せれば null。 */
export const removeTeamBlocked = atom((get) =>
  removeTeamBlock({ teams: get(roomTeams) ?? [], members: get(members) ?? [] }),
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

/** 歌唱中の同期（F24〜F29）。 */
export const sync = atom((get) => get(displayed)?.sync ?? null);
/** 歌唱中か。デモのあいだは数えない。 */
export const singing = atom((get) => get(stage) === "locked" && get(sync) !== null);
const sungMarks = atom((get) => get(singing) || (get(stage) === "revealed" && get(sync) !== null));

const glowPickingSince = atom<number | null>(null);
/** 司会者が手動発光のワードを選んでいる（F27）。同期が変わったらやめる。 */
export const glowPicking = atom(
  (get) => get(singing) && get(hostMode) && get(glowPickingSince) === get(sync)?.startedAt,
  (get, set, on: boolean) => set(glowPickingSince, on ? (get(sync)?.startedAt ?? null) : null),
);

/** 盤面の見出しと、その下の1行。曲名は締め切るまで伏せる（指示書7）。 */
export const heading = atom((get) => {
  const { dataset, song } = get(tune);
  const artist = dataset?.artist.name;
  const hidden = get(stage) === "titleShown" || get(stage) === "betting";
  return hidden ? { title: artist, sub: TITLE_LATER, hidden } : { title: song?.title, sub: artist, hidden };
});

/** そのカードの発光と回数。差は届いたときに1回だけ数え、過ぎた光り方は流し直さない（F29、例外57、58）。 */
export const cardGlow = atomFamily((wordId: string) =>
  selectAtom(
    atom((get) => (get(sungMarks) ? cardGlowOf(get(sync)!, wordId, serverClock(get), get(stage)!) : null)),
    keptGlow,
  ),
);

/** 自チームの残高から、返事待ちのチップを引いた額。 */
export const spendable = atom((get) => {
  const placing = get(pendingOps).filter((op): op is PlaceOp => op.kind === "place");
  return Math.max(0, (get(myTeam)?.coins ?? 0) - placing.reduce((sum, op) => sum + op.amount, 0));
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
/** ニックネーム変更のダイアログの入力欄の値。打つ前はいまの名前を出す。ダイアログを閉じたら戻す。 */
export const nicknameDraft = atomWithDefault((get) => get(me)?.nickname ?? "");
nicknameDraft.onMount = (set) => () => set(RESET);

/** 確認ダイアログで聞いている操作。 */
export const confirm = atom((get) => {
  const request = get(adminRequest);
  return request.status === "confirming" ? request.action : null;
});
/**
 * 確認ダイアログに出す操作。聞いている操作か、閉じたあとは最後に聞いた操作（閉じる動きのあいだも問いと説明を出したままにし、
 * 取り消せない操作が、取り消せる説明に変わらない）。まだ聞いていなければ null。
 */
export const confirmShown = lastShown(confirm);
/** 司会者の操作を送って、受け付けたか断ったかの返事を待っているあいだ true。 */
export const adminBusy = atom((get) => get(adminRequest).status === "sending");
/** 手動発光で押せるか。選んでいなければ null。 */
export const glowTap = atom((get) => (get(glowPicking) ? get(live) && !get(adminBusy) : null));
/**
 * サーバーの返事（局面か知らせ）を待っているか。チップ、司会者の操作、チームの変更、司会者モードのオン・オフ。
 * 通信が知らせなく切れたら返事が来ないので、room-link がこれを見て、待ちすぎたらつなぎ直す。
 */
export const awaitingReply = atom(
  (get) =>
    get(pendingOps).length > 0 ||
    get(adminBusy) ||
    get(teamRequests).length > 0 ||
    get(hostRequest).status === "sending",
);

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

/** 締切時刻までの残り秒（切り上げ）。読む画面があるあいだだけ数え直す。締切時刻がなければ null。 */
export const remaining = atom((get) => {
  get(ticking);
  const at = get(deadline);
  if (typeof at !== "number") return null;
  return Math.max(0, Math.ceil((at - serverClock(get)) / 1000));
});

/** 締切時刻を過ぎた。残り秒と同じ時計で数えるので、残り時間の表示が 0 になるのと同じときに変わる。 */
export const timeUp = atom((get) => get(remaining) === 0);

/** 歌唱中の曲の位置（秒）。0 から曲の長さまでに収め、同期を終えたら数えない。 */
export const songSeconds = atom((get) => {
  const current = get(sync);
  if (current === null || current.ended) return null;
  get(ticking);
  const ms = serverClock(get) - current.startedAt + current.offsetMs;
  return Math.floor(Math.min(Math.max(ms, 0), current.durationMs ?? Infinity) / 1000);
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
 * 開示した曲で自チームが増やしたコイン（差し引き）と、演出の段階。大穴は盤面でいちばん高いオッズのワードを当てたとき。
 * `paid` は開示で残高に足された額（賭けた分を含む）。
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

export const betRows = atom((get) =>
  rowsFor(get(bets), { own: get(myId), team: get(myTeamId) }, get(undoing), get(pendingOps), get(board)),
);
const personal = atom((get) => personalTotals(get(betRows)));
export const personalStake = atom((get) => get(personal).total);
export const cardStake = atomFamily((wordId: string) => atom((get) => get(personal).words.get(wordId) ?? 0));
export const refundSummary = atom((get) => (get(confirmShown)?.kind === "abort" ? refundText(get(bets)) : ""));

/** 送信中は手前の確定済みチップを代わりに外さない。 */
export const lastChip = atom((get): Bet | null => {
  if (!get(table).open || get(pendingOps).some((op) => op.kind === "place")) return null;
  const undo = get(undoing);
  return get(bets).findLast((bet) => bet.memberId === get(myId) && !undo.has(bet.opId)) ?? null;
});
/** 送信中のチップは押せない（`sending`）。 */
export const undoTarget = atom((get) => undoTargetOf(get(board), get(pendingOps), get(lastChip)));

/** 局面から出す画面を決める。 */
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
export const serverNow = (offset: number): ReturnType<typeof serverTime> => serverTime(Date.now() + offset);

/** 端末の時計で締切時刻を過ぎた。サーバーの締め切りが届く前でもタップを受け付けない（要件の例外12）。 */
const pastDeadline = (get: Getter) => serverClock(get) >= (get(deadline) ?? Infinity);
/** いまはタップ（チップを置く、外す）を受け付けない。賭けられないか、端末の時計で締切時刻を過ぎた。 */
const tapsClosed = (get: Getter) => !get(canBet) || pastDeadline(get);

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
    // 司会者モードとチームの変更の返事も失われたかもしれないので待つのをやめる。オン・オフが戻ったら訳を知らせる
    const asked = get(hostRequest);
    if (asked.status === "sending" && asked.on !== isMe(view.hostId, get(myId))) set(notify, HOST_NOT_SWITCHED);
    set(hostRequest, { type: "lost" });
    set(teamRequests, []);
  }
  // 局面が進んだら、開いていた確認ダイアログを閉じる
  if (before?.version !== view.version) set(adminRequest, { type: "cancel" });
  // 送ったチームの変更は、局面でそうなったか断られる局面になったら待つのをやめる。ロビーを離れて断られたら訳を知らせる
  const settled = settleTeams(view, get(myId), get(teamRequests));
  set(teamRequests, settled.pending);
  if (settled.refused) set(notify, "チームを変えられませんでした");
  followHost(get, set, before?.hostId ?? null, view.hostId);
  set(fanfareRound, (current) => nextFanfare(before, view, current));
  set(finale, (shown) => nextFinale(before, view, shown));
  set(rejection, null);
  // 見る局面に進んだら（同じ局面でも版が変われば進んだと数える）、司会者のシートを閉じる。賭けが入っても局面は変わらない
  const watching = watchKey(view);
  const syncStarted = view.sync !== null && !before?.sync;
  if (syncStarted || (watching !== null && watching !== watchKey(before))) set(hostSheetOpen, false);
  if (view.phase !== "locked") set(glowPickingSince, null);
  set(snapshot, view);
  set(clockOffset, message.serverNow - get(clock).read());
  set(connection, "live");
}

/** 司会者が代わった（`before` から `after`）ときに、司会者モードを待っていた端末の状態を合わせる。 */
function followHost(get: Getter, set: Setter, before: string | null, after: string | null): void {
  if (before !== after) {
    // 前の司会者の端末で開いていた確認ダイアログとシートを閉じる（代わったあとに押しても断られる。また司会者になっても、
    // 閉じたところから始める）
    set(adminRequest, { type: "cancel" });
    set(hostSheetOpen, false);
    // 送ったオン・オフのとおりに代わったら待つのをやめ、代わるかを聞いていたら聞くのをやめる
    set(hostRequest, { type: "moved", mine: isMe(after, get(myId)) });
  }
}

/**
 * サーバーから届いたメッセージを入れる。届くメッセージの種類（ServerMessage）ごとの switch にして、局面と返事待ちのチップを
 * 読んで書く順番を1か所で追えるようにする。局面から決める値（届いていないチップ、演出を出すか）は上の関数で決める。
 */
export const receive = atom(null, (get, set, message: Exclude<ServerMessage, { type: "room.patch" }>) => {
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
      const { op } = message;
      if (op.kind === "undo" && get(pendingOps).some((each) => each.opId === op.opId)) {
        const chip = get(bets).find((each) => each.opId === op.target);
        if (chip) set(returned, (prev) => [...prev, chip]);
      }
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
      if (op?.kind === "undo") {
        const chip = get(bets).find((each) => each.opId === op.target);
        if (chip) set(rejection, { id: nextSerial(), wordId: chip.wordId });
      }
      settle(message.opId);
      // 本人あての返事は同じ参加証のすべての接続に届く。ほかのタブで送った操作の却下は、ここでは知らせない
      if (op) set(notify, betFailure(op.kind, message.reason));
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
      set(hostRequest, { type: "busy" });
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

export const undoChip = atom(null, (get, set, id: string) => {
  if (!get(canUndo) || pastDeadline(get) || get(undoing).has(id)) return null;
  const target = get(bets).find((bet) => bet.opId === id);
  if (!target || target.memberId !== get(myId)) return null;
  const opId = crypto.randomUUID();
  set(pendingOps, { type: "sent", op: { kind: "undo", opId, target: target.opId } });
  get(outbox).post({ type: "bet.undo", opId, target: target.opId });
  return target;
});

export const undoLast = atom(null, (get, set, expectedId?: string) => {
  const target = get(lastChip);
  if (!target || (expectedId !== undefined && expectedId !== target.opId)) return null;
  return set(undoChip, target.opId);
});

/**
 * ロビーでニックネームやチームを変える。チームの null は、どのチームにも入らない。チームは返事を待たずに画面に重ねる
 * （ニックネームはサーバーが整え、同じチームの同じ名前に番号を付けるので、届いた局面で出す）。
 */
export const updateMember = atom(null, (get, set, change: { nickname?: string; teamId?: string | null }) => {
  const { teamId } = change;
  if (teamId !== undefined) set(teamRequests, (sent) => [...sent, { teamId }]);
  get(outbox).post({ type: "member.update", ...change });
});

/**
 * 司会者モードをオン・オフする。オンにしたとき、ほかの人がオンにしていれば、サーバーが `host.busy` で知らせてくる
 * （`hostBusy` が立つ）。`takeover` で送り直すと、その人から代わる。
 */
export const setHostMode = atom(null, (get, set, on: boolean) => {
  set(hostRequest, { type: "send", on });
  get(outbox).post(on ? { type: "host.claim", takeover: false } : { type: "host.release" });
});
/** 司会者を代わる（`hostBusy` で聞いたあと）。返事を待たずに、聞くのをやめる。 */
export const takeOverHost = atom(null, (get, set) => {
  set(hostRequest, { type: "send", on: true });
  get(outbox).post({ type: "host.claim", takeover: true });
});
/** 代わるのをやめる。 */
export const cancelTakeOver = atom(null, (_get, set) => set(hostRequest, { type: "cancel" }));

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
