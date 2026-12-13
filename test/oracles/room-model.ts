/**
 * ルームのオラクル（room.oracle.test.ts、room-core.oracle.test.ts）が共有する、履歴の文法、独立したモデル、RoomCore の駆動。
 * テストを登録しない（オラクルのファイルから読む）。
 *
 * モデルは要件定義書（局面の表、例外の表、コインの持ち方）と、要件にない実装の決定（賭けの返事、保存できなかった操作）から書いた、
 * ルーム全体の純粋なステップ関数 `step(state, action) → { state, expected }`。実装（src/server/room/ の下）は読み込まない。読み込むのは型と、テストのデータセット（test/datasets.ts。ここで同じオッズの当たりを2曲に持つ歌手C を足す）と、
 * 練習の盤面（src/shared/demo.ts。データで、ルールではない）だけ。本物の RoomCore は、読み込みで投げた例外も観察にするため、
 * オラクルの駆動の中で import して Room に渡す。要件の数（猶予の3秒、救済の100枚、チップの額、
 * チームの上限5と下限2、人数の上限100、デモのコイン1000、名前の上限12）はここに書く。
 */
import * as fc from "fast-check";
import type { createRoomCore, restoreRoomCore, RoomCore, RoomDeps } from "../../src/server/room/service/room-core";
import type { DatasetSource } from "../../src/server/room/service/ports";
import type { datasetsOf, parseStored } from "../../src/server/room/service/stored";
import type { Outgoing } from "../../src/server/room/usecase/commands";
import type { Dataset } from "../../src/shared/dataset";
import { DEMO_DATASET } from "../../src/shared/demo";
import type { AdminAction, ClientMessage, Phase, RoomView } from "../../src/shared/protocol";
import type { Settings } from "../../src/shared/rules";
import { datasets } from "../datasets";
import { roomDeps } from "../fakes";
import type { FakeClock } from "../fakes";

// ---- 要件の数 ----

/** チップの額面（用語の「チップ」）。 */
const CHIP_AMOUNTS = [10, 50, 100, 500] as const;
/** 締切時刻のあとも受け付ける時間（未決事項6）。 */
const GRACE_MS = 3000;
/** 残高が最小のチップより少ないチームに、次の曲名表示で配る額（例外36、未決事項9）。 */
const RESCUE = 100;
/** チームの上限と下限（12/8 に司会者が増やす・減らすと決めた）と、最初のチームの数（未決事項24）。 */
const MAX_TEAMS = 5;
const MIN_TEAMS = 2;
const FIRST_TEAMS = 3;
/** 1つのルームに入れる人数（設計）。 */
const MAX_MEMBERS = 100;
/** デモの練習用のコイン（F19、設計）。 */
const DEMO_COINS = 1000;
/** ニックネームの上限（UTF-16 の単位で数える。設計）。 */
const NAME_MAX = 12;
/** 誰も入っていないルームは10分、ほかは12時間操作がなければ部屋番号を空ける（設計）。 */
const EMPTY_MS = 10 * 60 * 1000;
const STALE_MS = 12 * 60 * 60 * 1000;
/** 出現の時刻（いちばん明るい時刻）より前に光り始める時間（F26、未決事項36）と、司会者の補正の幅（F25）。 */
const GLOW_LEAD_MS = 2000;
const MANUAL_GLOW_LIMIT = 50;
const SYNC_STEPS = [-5000, -1000, 1000, 5000] as const;

/**
 * オラクルだけが足す歌手。2曲の答えのワードが同じオッズ（2倍）なので、同じ額を当てると、最高配当と1曲の増減が2曲で
 * 同じ値になる（最終結果の「同じ値なら先の曲」を通すため。テストのデータセットには同じオッズの当たりがない）。
 */
const artistC: Dataset = {
  schemaVersion: 1,
  artist: { id: "artist-c", name: "歌手C" },
  words: [
    { id: "c-moon", text: "月", odds: 2 },
    { id: "c-sea", text: "海", odds: 2 },
  ],
  songs: [
    // 0秒の出現（同期を始めたときにもう光る）と、同じワードの2回目の出現（F26）
    {
      id: "c1",
      title: "曲C1",
      answers: ["c-moon"],
      timeline: {
        durationMs: 20_000,
        occurrences: [
          { wordId: "c-moon", atMs: 0 },
          { wordId: "c-moon", atMs: 9000 },
        ],
      },
    },
    { id: "c2", title: "曲C2", answers: ["c-sea"] },
  ],
};
export const DATASETS: readonly Dataset[] = [...datasets, artistC];
const START_NOW = 1_000_000;

// ---- 計画（resolve のあとの具体的な操作） ----

export type Step =
  | { t: "join"; nickname: string; team: string | null }
  /** 司会者モードのオン（`on`。`takeover` ならほかの人から代わる）とオフ。 */
  | { t: "host"; member: number; on: boolean; takeover: boolean }
  | { t: "crowd"; count: number }
  | { t: "place"; member: number; opId: string; word: string; amount: number }
  | { t: "undo"; member: number; opId: string; target: string }
  | { t: "update"; member: number; nickname?: string; team?: string | null }
  | { t: "admin"; member: number; action: AdminAction; stale: boolean; ahead?: boolean }
  | { t: "tick"; to: number }
  | { t: "alarm" }
  | { t: "restore" }
  | { t: "refuse"; member: number; message: ClientMessage }
  | { t: "stranger"; start: boolean; team: string }
  | { t: "inUse"; idleMs: number }
  | { t: "auth"; member: number; good: boolean }
  | { t: "restoreBad"; corrupt: Corruption };
/** 壊し方。保存の局面（版、終わった局面、機械の印）と、ルームと一緒に置くデータ（形の合わないもの、検査に通らない前の版）。 */
const CORRUPTIONS = [
  "roomVersion",
  "demoVersion",
  "roomStatus",
  "demoStatus",
  "noMachine",
  "noData",
  "brokenData",
] as const;
export type Corruption = (typeof CORRUPTIONS)[number];
export type Plan = { settings: Settings; steps: Step[] };

// ---- モデルの状態 ----

type Bet = { opId: string; member: number; teamId: string; wordId: string; amount: number };
/** 受け付けた取り消し（いまの曲の分）。同じ操作番号の送り直しに同じ知らせを返すのに使う。 */
type Undone = { opId: string; member: number; teamId: string; target: string };
type Coins = Record<string, number>;
/** 開示した1曲。最終結果に使う。当たったチップ（置いた順）と、チームごとの増減（その曲で最初に置いた順）。 */
type Round = {
  artistId: string;
  songId: string;
  hits: { teamId: string; wordId: string; odds: number }[];
  deltas: [string, number][];
};
type Demo = { phase: "practicing" | "practiceRevealed"; coins: Coins; bets: Bet[]; undone: Undone[] };
/**
 * 歌唱中の同期（F24〜F28）。`startedAt` は曲の0秒にした時刻、`offsetMs` は補正、`shown` は知らせた出現の数（タイムラインの
 * 頭から）、`glows` は光らせた順の発光（出現と手動発光）。`ended` なら残りの出現は知らせない。
 */
type Sync = {
  startedAt: number;
  offsetMs: number;
  shown: number;
  /** `occurrence` はタイムラインの出現の番号。手動発光には無い。 */
  glows: { wordId: string; at: number; occurrence?: number }[];
  ended: boolean;
};
export type State = {
  now: number;
  phase: Phase;
  settings: Settings;
  teams: string[];
  /** `teamId` が null のメンバーは、どのチームにも入らない（司会だけの人。12/8 決定）。 */
  members: { nickname: string; teamId: string | null }[];
  artistId: string | null;
  songId: string | null;
  rounds: Round[];
  coins: Coins;
  bets: Bet[];
  undone: Undone[];
  beforeTitle: Coins;
  beforeReveal: { coins: Coins; rounds: Round[] } | null;
  deadline: number | null;
  demo: Demo | null;
  version: number;
  /** 司会者モードの人（参加順の番号）。ルームに1人だけ（12/8 決定）。 */
  host: number | null;
  /** 戻したときに締めたか発光を知らせて、まだ誰にも配っていない。次の操作かアラームで配る。 */
  pendingClose: boolean;
  sync: Sync | null;
};

export const initialState = (settings: Settings): State => ({
  now: START_NOW,
  phase: "lobby",
  settings,
  teams: Array.from({ length: FIRST_TEAMS }, (_, i) => `t${i + 1}`),
  members: [],
  artistId: null,
  songId: null,
  rounds: [],
  coins: {},
  bets: [],
  undone: [],
  beforeTitle: {},
  beforeReveal: null,
  deadline: null,
  demo: null,
  version: 0,
  host: null,
  pendingClose: false,
  sync: null,
});

// ---- 観察の形（モデルと駆動の両方がこの形で返す） ----

/** 送るメッセージ。宛先はメンバーの参加順の番号。スナップショットは局面だけを見る（中身は view で比べる）。 */
export type Msg =
  | { to: "all" | number; type: "room.snapshot"; phase: Phase }
  | { to: "all" | number; type: "bet.applied"; op: unknown; teamId: string; coins: number; demo: boolean }
  | { to: "all" | number; type: "bet.rejected"; opId: string; reason: string }
  | { to: "all" | number; type: "admin.accepted" }
  | { to: "all" | number; type: "admin.rejected"; version: number; reason: string }
  | { to: "all" | number; type: "host.busy"; hostId: number }
  | { to: "all" | number; type: "other"; raw: unknown };

/** 局面そのものの見え方（ViewProjection から、局面から求めるアラームの時刻と部屋の一覧を除いたもの）。 */
export type SceneProjection = Omit<ViewProjection, "alarmAt" | "peek">;
const sceneOf = ({ alarmAt: _alarmAt, peek: _peek, ...scene }: ViewProjection): SceneProjection => scene;

export type ViewProjection = {
  phase: Phase;
  version: number;
  settings: Settings;
  teams: { id: string; name: string; coins: number }[];
  members: { id: number; nickname: string; teamId: string | null }[];
  hostId: number | null;
  artistId: string | null;
  songId: string | null;
  played: number;
  playedSongIds: string[];
  playedSongs: { artistId: string; songId: string }[];
  deadline: number | null;
  bets: Bet[];
  answers: string[] | null;
  demo: { phase: string; coins: Coins; bets: Bet[] } | null;
  /** 同期。発光の ID は作り方を要件が決めていないので、ID どうしが違うことだけを見る（`glowIdsDistinct`）。 */
  sync: {
    startedAt: number;
    offsetMs: number;
    durationMs: number | null;
    ended: boolean;
    glows: { wordId: string; at: number }[];
    glowIdsDistinct: boolean;
  } | null;
  alarmAt: number | null;
  peek: { phase: Phase; teams: { id: string; name: string; memberCount: number }[] };
};

/** 1歩の結果。`result` は join などの戻り値、`out` は送るメッセージ。 */
export type Expected = { out: Msg[]; result: unknown; view: ViewProjection; accepted: boolean; final: FinalAllowed };

/**
 * 最終結果として許される値。最高配当は1つに決まる（同じ曲の同点はみな出す）。1曲でいちばん増えたチームは、
 * 同じ値が並んだときの選び方が曲をまたぐときだけ決まっているので、許される値の候補を持つ。
 */
type FinalAllowed = {
  shown: boolean;
  bestHits: { teamId: string; artistId: string; wordId: string; odds: number }[];
  bestRound: { teamId: string; delta: number; round: number }[];
};

// ---- ルール（1つの規則を1か所に） ----

const datasetOf = (artistId: string | null) => DATASETS.find((dataset) => dataset.artist.id === artistId);
const songOf = (artistId: string | null, songId: string | null) =>
  datasetOf(artistId)?.songs.find((song) => song.id === songId);
/** 盤面: 曲に board があればそのワード、なければ歌手のワード表全体（F5）。 */
const boardOf = (artistId: string | null, songId: string | null): string[] => {
  const dataset = datasetOf(artistId);
  const song = songOf(artistId, songId);
  if (!dataset || !song) return [];
  return dataset.words.map((w) => w.id).filter((id) => !song.board || song.board.includes(id));
};
const DEMO_BOARD = DEMO_DATASET.words.map((w) => w.id);
/** 当たりの払い戻し: 額 × オッズ（賭けた分を含む。F8）。チップは10の倍数、オッズは小数1桁までなので整数。 */
const payoutOf = (amount: number, odds: number) => Math.round(amount * odds);
const teamName = (id: string) => `チーム${id.slice(1)}`;

/** 同じチームの同じ名前には、2から順に空いている番号を付ける。番号を付けても12に収まるよう、元の名前を1文字ずつ削る（例外33）。 */
function numberedName(taken: readonly string[], nickname: string): string {
  if (!taken.includes(nickname)) return nickname;
  // 文字（コードポイント）ごとに分ける（文字列の for...of はコードポイントごとに回る。本番と同じ）
  const chars: string[] = [];
  for (const char of nickname) chars.push(char);
  for (let n = 2; ; n++) {
    let base = chars;
    while (base.join("").length + String(n).length > NAME_MAX) base = base.slice(0, -1);
    const name = `${base.join("")}${n}`;
    if (!taken.includes(name)) return name;
  }
}

/** 当たったワードに賭けたチップの払い戻しを、チームごとに足す（開示。F8、F11）。 */
function settle(coins: Coins, bets: readonly Bet[], dataset: Dataset, answers: readonly string[]) {
  const next = { ...coins };
  const deltas = new Map<string, number>();
  const hits: Round["hits"] = [];
  for (const chip of bets) {
    const odds = dataset.words.find((w) => w.id === chip.wordId)?.odds ?? 0;
    const back = answers.includes(chip.wordId) ? payoutOf(chip.amount, odds) : 0;
    if (answers.includes(chip.wordId)) hits.push({ teamId: chip.teamId, wordId: chip.wordId, odds });
    next[chip.teamId] = (next[chip.teamId] ?? 0) + back;
    deltas.set(chip.teamId, (deltas.get(chip.teamId) ?? 0) + back - chip.amount);
  }
  return { coins: next, hits, deltas: [...deltas] };
}

/** 置いたチップを全部それぞれのチームに戻す（中断。例外14、21）。 */
const refunded = (coins: Coins, bets: readonly Bet[]) => {
  const next = { ...coins };
  for (const chip of bets) next[chip.teamId] = (next[chip.teamId] ?? 0) + chip.amount;
  return next;
};

/** 曲名を出せるのは、選んだ歌手のまだ流していない曲で、設定の曲数に達していないとき（例外32、49）。 */
const playable = (model: State, songId: string) =>
  model.rounds.length < model.settings.songCount &&
  !model.rounds.some((r) => r.artistId === model.artistId && r.songId === songId) &&
  songOf(model.artistId, songId) !== undefined;

/** 曲名を出す（待機から、開示のあとの次の曲）。残高が最小のチップより少ないチームに救済を配る。 */
const titled = (model: State, songId: string): State => ({
  ...model,
  phase: "titleShown",
  songId,
  beforeTitle: model.coins,
  coins: Object.fromEntries(
    Object.entries(model.coins).map(([id, coins]) => [id, coins < CHIP_AMOUNTS[0] ? RESCUE : coins]),
  ),
  bets: [],
  undone: [],
  beforeReveal: null,
  sync: null,
});
const leaveRound = (): Partial<State> => ({
  songId: null,
  deadline: null,
  bets: [],
  undone: [],
  beforeReveal: null,
  sync: null,
});

/** 締切時刻 + 猶予を過ぎていれば締める（未決事項6、例外10）。 */
const closes = (model: State) =>
  model.phase === "betting" && model.deadline !== null && model.now >= model.deadline + GRACE_MS;
const closed = (model: State): State => ({ ...model, phase: "locked", deadline: null });

const timelineOf = (model: State) => songOf(model.artistId, model.songId)?.timeline;
/** 曲の位置 `atMs` がいちばん明るくなる時刻。補正が正なら曲の位置を先へ進める（F25）。 */
const peak = (sync: Sync, atMs: number) => sync.startedAt + atMs - sync.offsetMs;

/**
 * 歌唱中の時計を `model.now` まで進める。光り始める時刻（いちばん明るい時刻の2秒前）が来た出現を、まだ知らせていないものから
 * 時刻の順に知らせる（休止のあいだに来た分もまとめて。例外59）。曲の終わりを過ぎたら同期を終える。知らせた出現は、補正で
 * 曲の位置を戻しても知らせ直さない（未決事項39）。変わらなければ同じ値。
 */
function clocked(model: State): State {
  const { sync } = model;
  const timeline = timelineOf(model);
  if (model.phase !== "locked" || !sync || sync.ended || !timeline) return model;
  let { shown } = sync;
  const glows = [...sync.glows];
  // 出現は1回だけ知らせる（要件定義書「歌唱の同期」、例外58）。開示の取り消しで戻した番号より先に、光ったまま残した出現がある
  const glowed = new Set(sync.glows.map((glow) => glow.occurrence));
  for (const { wordId, atMs } of timeline.occurrences.slice(shown)) {
    if (peak(sync, atMs) - GLOW_LEAD_MS > model.now) break;
    if (!glowed.has(shown)) glows.push({ wordId, at: peak(sync, atMs), occurrence: shown });
    shown += 1;
  }
  const ended = model.now >= peak(sync, timeline.durationMs);
  if (shown === sync.shown && !ended) return model;
  return { ...model, sync: { ...sync, shown, glows, ended } };
}

/**
 * 開示で、まだ山の来ていない発光を取り下げる。取り下げた出現は、開示を取り消したあとの同期でもう一度知らせる
 * （要件定義書の状態の表「開示の取り消し」: 発光の記録は保ち、同期を続ける）。山の来た発光は、あとの番号でも残す。
 */
function withdrawn(sync: Sync, now: number): Sync {
  const glows = sync.glows.filter((glow) => glow.at <= now);
  const unsung = sync.glows.flatMap((glow) =>
    glow.at > now && glow.occurrence !== undefined ? [glow.occurrence] : [],
  );
  return { ...sync, shown: Math.min(sync.shown, ...unsung), glows };
}

/** 歌唱中のアラーム: 次の出現が光り始める時刻か、曲の終わりの早いほう。同期を終えたか、タイムラインがなければ null。 */
function syncAlarm(model: State): number | null {
  const { sync } = model;
  const timeline = timelineOf(model);
  if (model.phase !== "locked" || !sync || sync.ended || !timeline) return null;
  const end = peak(sync, timeline.durationMs);
  const upcoming = timeline.occurrences[sync.shown];
  return upcoming ? Math.min(peak(sync, upcoming.atMs) - GLOW_LEAD_MS, end) : end;
}

/** 歌唱中の司会者の操作（F24、F25、F27、F28、例外53〜56）。版番号は上げない（局面が変わらない）。 */
function adminSinging(model: State, action: AdminAction): State | null {
  const { sync } = model;
  if (model.phase !== "locked") return null;
  switch (action.kind) {
    case "syncStart":
      // 同期は1曲に1回だけ始める。タイムラインのない曲でも始められる（手動発光だけで遊ぶ）
      if (sync) return null;
      return clocked({ ...model, sync: { startedAt: model.now, offsetMs: 0, shown: 0, glows: [], ended: false } });
    case "syncAdjust":
      if (!sync || sync.ended) return null;
      return clocked({ ...model, sync: { ...sync, offsetMs: sync.offsetMs + action.deltaMs } });
    case "syncReset":
      if (!sync || sync.ended || sync.offsetMs === 0) return null;
      return clocked({ ...model, sync: { ...sync, offsetMs: 0 } });
    case "manualGlow":
      // 同期を終えたあとも光らせられる（例外55）。盤面にないワードは断る（例外56）
      // 手動発光は1曲50回まで
      if (!sync || !boardOf(model.artistId, model.songId).includes(action.wordId)) return null;
      if (sync.glows.filter((glow) => glow.occurrence === undefined).length >= MANUAL_GLOW_LIMIT) return null;
      return { ...model, sync: { ...sync, glows: [...sync.glows, { wordId: action.wordId, at: model.now }] } };
    case "syncEnd":
      if (!sync || sync.ended) return null;
      return { ...model, sync: { ...sync, ended: true } };
    default:
      return null;
  }
}

/** 司会者の操作を本番の局面に通す。受け付けなければ null（何も変えない）。 */
function adminRoom(model: State, action: AdminAction): State | null {
  switch (action.kind) {
    case "updateSettings":
      return model.phase === "lobby" ? { ...model, settings: { ...model.settings, ...action.settings } } : null;
    case "addTeam":
      if (model.phase !== "lobby" || model.teams.length >= MAX_TEAMS) return null;
      return { ...model, teams: [...model.teams, `t${model.teams.length + 1}`] };
    case "removeTeam": {
      // 減らすのは最後のチームで、誰も入っていないときだけ（12/8 決定）
      const last = model.teams.at(-1)!;
      if (model.phase !== "lobby" || model.teams.length <= MIN_TEAMS) return null;
      if (model.members.some((member) => member.teamId === last)) return null;
      return { ...model, teams: model.teams.slice(0, -1) };
    }
    case "startGame":
      // チームに入っている人がいなければ始めない（司会だけの人では遊べない）
      if (model.phase !== "lobby" || !model.members.some((member) => member.teamId !== null)) return null;
      return {
        ...model,
        phase: "waiting",
        coins: Object.fromEntries(model.teams.map((t) => [t, model.settings.initialCoins])),
      };
    case "changeArtist":
      if (!datasetOf(action.artistId)) return null;
      if (model.phase === "waiting") return { ...model, artistId: action.artistId };
      if (model.phase === "revealed") return { ...model, ...leaveRound(), phase: "waiting", artistId: action.artistId };
      return null;
    case "showTitle":
      return model.phase === "waiting" && playable(model, action.songId) ? titled(model, action.songId) : null;
    case "nextSong":
      return model.phase === "revealed" && playable(model, action.songId) ? titled(model, action.songId) : null;
    case "betStart":
      return model.phase === "titleShown"
        ? { ...model, phase: "betting", deadline: model.now + model.settings.betSeconds * 1000 }
        : null;
    case "abort":
      if (model.phase !== "betting" && model.phase !== "locked") return null;
      return {
        ...model,
        phase: "titleShown",
        coins: refunded(model.coins, model.bets),
        bets: [],
        undone: [],
        deadline: null,
        sync: null,
      };
    case "reveal": {
      if (model.phase !== "locked") return null;
      const dataset = datasetOf(model.artistId)!;
      const { answers } = songOf(model.artistId, model.songId)!;
      const { coins, hits, deltas } = settle(model.coins, model.bets, dataset, answers);
      const round: Round = { artistId: model.artistId!, songId: model.songId!, hits, deltas };
      return {
        ...model,
        phase: "revealed",
        // まだ歌われていない出現（光り始めたが山の前）は数えず、取り消せばまた知らせる
        sync: model.sync && withdrawn(model.sync, model.now),
        beforeReveal: { coins: model.coins, rounds: model.rounds },
        coins,
        rounds: [...model.rounds, round],
      };
    }
    case "undo":
      // 取り消しは直前の1段階だけ（例外20、22、24、25）
      if (model.phase === "titleShown") return { ...model, phase: "waiting", coins: model.beforeTitle, songId: null };
      if (model.phase === "revealed") {
        return {
          ...model,
          phase: "locked",
          coins: model.beforeReveal!.coins,
          rounds: model.beforeReveal!.rounds,
          beforeReveal: null,
        };
      }
      if (model.phase === "finished") return { ...model, phase: "waiting" };
      return null;
    case "final":
      if (model.phase !== "revealed" || model.rounds.length < model.settings.songCount) return null;
      return { ...model, ...leaveRound(), phase: "finished" };
    case "end":
      if (model.phase === "waiting") return { ...model, phase: "finished" };
      if (model.phase === "revealed") return { ...model, ...leaveRound(), phase: "finished" };
      return null;
    case "playAgain":
      return model.phase === "finished" ? { ...model, phase: "lobby", rounds: [] } : null;
    case "close":
      return model.phase === "finished" ? { ...model, phase: "closed" } : null;
    default:
      return adminSinging(model, action);
  }
}

/** デモを開いたままでも本番に通す操作（例外42、45、決定18）。 */
const DURING_DEMO: ReadonlySet<AdminAction["kind"]> = new Set(["startGame", "undo", "addTeam"]);
/** デモを開ける局面（例外44）。 */
const DEMO_PHASES: ReadonlySet<Phase> = new Set(["lobby", "waiting", "revealed"]);

function admin(model: State, action: AdminAction): State | null {
  const freshDemo = (teams: readonly string[]): Demo => ({
    phase: "practicing",
    coins: Object.fromEntries(teams.map((t) => [t, DEMO_COINS])),
    bets: [],
    undone: [],
  });
  switch (action.kind) {
    case "demoStart":
      return model.demo || !DEMO_PHASES.has(model.phase) ? null : { ...model, demo: freshDemo(model.teams) };
    case "demoReveal": {
      if (model.demo?.phase !== "practicing") return null;
      const { coins } = settle(model.demo.coins, model.demo.bets, DEMO_DATASET, DEMO_DATASET.songs[0]!.answers);
      return { ...model, demo: { ...model.demo, phase: "practiceRevealed", coins } };
    }
    case "demoRetry":
      return model.demo?.phase === "practiceRevealed"
        ? { ...model, demo: freshDemo(Object.keys(model.demo.coins)) }
        : null;
    case "demoEnd":
      return model.demo ? { ...model, demo: null } : null;
    default:
      break;
  }
  // デモ中は本番を進めない（例外41、47）
  if (model.demo && !DURING_DEMO.has(action.kind)) return null;
  const next = adminRoom(model, action);
  if (!next) return null;
  // 開始でデモを閉じる（例外42、43）。ロビーのデモ中に足したチームにも練習のコインを配る（決定18）
  let demo = action.kind === "startGame" ? null : next.demo;
  if (action.kind === "addTeam" && demo) demo = { ...demo, coins: { ...demo.coins, [next.teams.at(-1)!]: DEMO_COINS } };
  // 局面か歌手が変わったときだけ版番号を上げる（例外18、19）
  const moved = next.phase !== model.phase || next.artistId !== model.artistId;
  return { ...next, demo, version: model.version + (moved ? 1 : 0) };
}

// ---- 1歩 ----

/** 参加していない人。駆動は部屋の知らない ID で送り、宛先はメンバーの番号に読み替えられないので -1 になる。 */
const STRANGER = -1;
const snap = (model: State, to: "all" | number = "all"): Msg => ({ to, type: "room.snapshot", phase: model.phase });

/** 保存できなかった操作を断る知らせ。種類を足したら、ここで断り方を決める（型の検査で止まる）。 */
function refusal(model: State, to: number, message: ClientMessage): Msg {
  switch (message.type) {
    case "bet.place":
    case "bet.undo":
      return { to, type: "bet.rejected", opId: message.opId, reason: "invalid" };
    case "admin":
      return { to, type: "admin.rejected", version: model.version, reason: "invalid" };
    // 名前とチーム、司会者のオン・オフは、今の局面で戻させる
    case "member.update":
    case "host.claim":
    case "host.release":
      return snap(model, to);
  }
}

/**
 * 操作の前に締め、歌唱中なら時計を進める。変わったなら全員への局面（戻したときに締めたか知らせた分も、ここで配る）。
 */
function closeFirst(model: State): { model: State; out: Msg[] } {
  const next = clocked(closes(model) ? closed(model) : model);
  if (next === model && !model.pendingClose) return { model, out: [] };
  const settled = { ...next, pendingClose: false };
  return { model: settled, out: [snap(settled)] };
}

function bet(s0: State, move: Extract<Step, { t: "place" | "undo" }>): { model: State; out: Msg[]; accepted: boolean } {
  const { model, out } = closeFirst(s0);
  const reply = (msg: Omit<Extract<Msg, { type: "bet.rejected" }>, "to">) => ({
    model,
    out: [...out, { to: move.member, ...msg }],
    accepted: false,
  });
  const reject = (reason: string) => reply({ type: "bet.rejected", opId: move.opId, reason });
  const { teamId } = model.members[move.member]!;
  const inDemo = model.demo !== null;
  const layer = model.demo ?? { coins: model.coins, bets: model.bets, undone: model.undone };
  // 同じ操作番号の操作（置いたチップか取り消し）をもう受け付けていたら、やり直さずに同じ知らせを送った端末にだけ返す。
  // ほかの人の操作と同じ番号は断る（例外17。取り消しは 12/6 に決めた）
  const same = layer.bets.find((b) => b.opId === move.opId);
  const sameUndo = layer.undone.find((each) => each.opId === move.opId);
  const done = same
    ? { member: same.member, teamId: same.teamId, op: { kind: "place", bet: same } }
    : sameUndo && {
        member: sameUndo.member,
        teamId: sameUndo.teamId,
        op: { kind: "undo", opId: sameUndo.opId, target: sameUndo.target },
      };
  if (done && done.member !== move.member) return reject("invalid");
  if (done) {
    const msg: Msg = {
      to: move.member,
      type: "bet.applied",
      op: done.op,
      teamId: done.teamId,
      coins: layer.coins[done.teamId] ?? 0,
      demo: inDemo,
    };
    return { model, out: [...out, msg], accepted: false };
  }
  // 受付中（デモは練習中）でなければ受け付けない（未決事項2、例外10）
  const open = inDemo ? model.demo!.phase === "practicing" : model.phase === "betting";
  if (move.t === "place") {
    // どのチームにも入っていない人は置けない。取り消しはチームを見ないので、チームを抜ける前に置いたチップは外せる
    if (teamId === null) return reject("invalid");
    const board = inDemo ? DEMO_BOARD : boardOf(model.artistId, model.songId);
    if (open && !board.includes(move.word)) return reject("invalid");
    if (open && (layer.coins[teamId] ?? 0) < move.amount) return reject("insufficient");
    if (!open) return reject("closed");
    const placed: Bet = { opId: move.opId, member: move.member, teamId, wordId: move.word, amount: move.amount };
    const next = {
      coins: { ...layer.coins, [teamId]: (layer.coins[teamId] ?? 0) - move.amount },
      bets: [...layer.bets, placed],
      undone: layer.undone,
    };
    const s2 = inDemo ? { ...model, demo: { ...model.demo!, ...next } } : { ...model, ...next };
    const op = { kind: "place", bet: placed };
    return {
      model: s2,
      out: [{ to: "all", type: "bet.applied", op, teamId, coins: next.coins[teamId]!, demo: inDemo }],
      accepted: true,
    };
  }
  // 外せるのは自分の置いたチップだけ（例外38、F22）
  const target = layer.bets.find((b) => b.opId === move.target);
  if (open && !target) return reject("invalid");
  if (open && target!.member !== move.member) return reject("notYours");
  if (!open) return reject("closed");
  const owner = target!.teamId;
  const next = {
    coins: { ...layer.coins, [owner]: (layer.coins[owner] ?? 0) + target!.amount },
    bets: layer.bets.filter((b) => b.opId !== move.target),
    undone: [...layer.undone, { opId: move.opId, member: move.member, teamId: owner, target: move.target }],
  };
  const s2 = inDemo ? { ...model, demo: { ...model.demo!, ...next } } : { ...model, ...next };
  const op = { kind: "undo", opId: move.opId, target: move.target };
  return {
    model: s2,
    out: [{ to: "all", type: "bet.applied", op, teamId: owner, coins: next.coins[owner]!, demo: inDemo }],
    accepted: true,
  };
}

export type StepResult = { state: State; out: Msg[]; result: unknown; accepted: boolean };

export function step(model: State, action: Step): StepResult {
  const none = (out: Msg[] = [], result: unknown = null): StepResult => ({
    state: model,
    out,
    result,
    accepted: false,
  });
  switch (action.t) {
    case "tick":
      return { state: { ...model, now: Math.max(model.now, action.to) }, out: [], result: null, accepted: false };
    case "join": {
      // ロビー（デモ中を含む）のあいだだけ入れる（例外34、40、46）
      if (model.phase !== "lobby") return none([], "started");
      if (model.members.length >= MAX_MEMBERS) return none([], "full");
      if (action.team !== null && !model.teams.includes(action.team)) return none([], "invalid");
      const taken = model.members.filter((member) => member.teamId === action.team).map((member) => member.nickname);
      const member = { nickname: numberedName(taken, action.nickname), teamId: action.team };
      const next = { ...model, members: [...model.members, member] };
      return { state: next, out: [snap(next)], result: model.members.length, accepted: true };
    }
    case "crowd": {
      let state = model;
      const results: unknown[] = [];
      for (let i = 0; i < action.count; i++) {
        const r = step(state, { t: "join", nickname: `c${i}`, team: "t1" });
        ({ state } = r);
        results.push(typeof r.result === "number" ? "ok" : r.result);
      }
      return { state, out: [], result: results.filter((r, i) => results.indexOf(r) === i), accepted: state !== model };
    }
    case "place":
    case "undo": {
      const r = bet(model, action);
      return { state: r.model, out: r.out, result: null, accepted: r.accepted || r.model.phase !== model.phase };
    }
    case "update": {
      const { model: s1, out } = closeFirst(model);
      const self = s1.members[action.member]!;
      const teamId = action.team === undefined ? self.teamId : action.team;
      // 名前とチームはロビーのあいだだけ変えられる（例外48）。どのチームにも入らない（null）も選べる
      if (s1.phase !== "lobby" || (teamId !== null && !s1.teams.includes(teamId))) {
        return { state: s1, out: [...out, snap(s1, action.member)], result: null, accepted: s1 !== model };
      }
      const taken = s1.members
        .filter((member, i) => i !== action.member && member.teamId === teamId)
        .map((member) => member.nickname);
      const member = { nickname: numberedName(taken, action.nickname ?? self.nickname), teamId };
      // 同じ名前とチームを選び直しただけなら、保存も配信もしない
      if (member.nickname === self.nickname && member.teamId === self.teamId) {
        return { state: s1, out, result: null, accepted: s1 !== model };
      }
      const next = { ...s1, members: s1.members.map((other, i) => (i === action.member ? member : other)) };
      return { state: next, out: [snap(next)], result: null, accepted: true };
    }
    case "admin": {
      const { model: s1, out } = closeFirst(model);
      const reject = (reason: string): StepResult => ({
        state: s1,
        out: [...out, { to: action.member, type: "admin.rejected", version: s1.version, reason }],
        result: null,
        accepted: s1 !== model,
      });
      // 司会者はルームに1人だけ。いまの司会者でない人の操作は、版番号より先に断る（12/8 決定）
      if (action.member !== s1.host) return reject("notHost");
      // 古い版番号の操作は却下する（例外18、19）
      if (action.stale) return reject("stale");
      const next = admin(s1, action.action);
      if (!next) return reject("invalid");
      // 結果の局面を全員に送るので、締めた分の局面は重ねて送らない
      return {
        state: next,
        out: [snap(next), { to: action.member, type: "admin.accepted" }],
        result: null,
        accepted: true,
      };
    }
    case "host": {
      const { model: s1, out } = closeFirst(model);
      const same = { state: s1, out, result: null, accepted: s1 !== model };
      if (!action.on) {
        // オフにできるのは、いまの司会者だけ
        if (s1.host !== action.member) return same;
        const next = { ...s1, host: null };
        // 結果の局面を全員に送るので、締めた分の局面は重ねて送らない
        return { state: next, out: [snap(next)], result: null, accepted: true };
      }
      if (s1.host === action.member) return same;
      // ほかの人がオンなら、代わると確かめたときだけ代わる。そうでなければ、送った人にいまの司会者を知らせる
      if (s1.host !== null && !action.takeover) {
        return { ...same, out: [...out, { to: action.member, type: "host.busy", hostId: s1.host }] };
      }
      const next = { ...s1, host: action.member };
      return { state: next, out: [snap(next)], result: null, accepted: true };
    }
    case "alarm": {
      const { model: s1, out } = closeFirst(model);
      return { state: s1, out, result: null, accepted: s1 !== model };
    }
    case "restore": {
      // 休止から起きても局面、賭け、点数は消えない（例外7）。締切 + 猶予を過ぎていれば起きたときに締め、
      // 歌唱中なら休止のあいだに来た出現をまとめて知らせる（例外59）
      const next = clocked(closes(model) ? closed(model) : model);
      if (next === model) return none();
      return { state: { ...next, pendingClose: true }, out: [], result: null, accepted: true };
    }

    case "stranger": {
      // 参加していない人（部屋の知らない ID）からの操作。名前とチームは今の局面を返して何も変えない。
      // 開始は、メンバーが1人もいなければ断る（resolve はメンバーがいないときだけ開始を送る）
      if (action.start) {
        return step(model, { t: "admin", member: STRANGER, action: { kind: "startGame" }, stale: false });
      }
      const { model: s1, out } = closeFirst(model);
      return { state: s1, out: [...out, snap(s1, STRANGER)], result: null, accepted: s1 !== model };
    }
    case "refuse":
      // 保存できなかった操作は、送った人にだけ今ある却下の知らせで断る（要件にない実装の決定）
      return none([refusal(model, action.member, action.message)]);
    case "inUse": {
      const limit = model.members.length === 0 ? EMPTY_MS : STALE_MS;
      return none([], {
        inUse: model.phase !== "closed" && action.idleMs < limit,
        idleLimit: limit,
        phase: model.phase,
      });
    }
    case "auth":
      // 合言葉が通った端末にだけ、今の局面を送る
      return none([], { ok: action.good, snapshot: action.good ? sceneOf(project(model)) : null });
    case "restoreBad":
      // 機械の版が違う保存や、局面にならない保存は戻さない。デモの分は、デモを開いているときだけ保存に入る
      return none([], action.corrupt.startsWith("demo") && !model.demo ? "ok" : null);
  }
}

// ---- 観察できる形にする ----

function project(model: State): ViewProjection {
  const answers = model.phase === "revealed" ? songOf(model.artistId, model.songId)!.answers : null;
  return {
    phase: model.phase,
    version: model.version,
    settings: model.settings,
    teams: model.teams.map((id) => ({ id, name: teamName(id), coins: model.coins[id] ?? 0 })),
    members: model.members.map((member, id) => ({ id, nickname: member.nickname, teamId: member.teamId })),
    hostId: model.host,
    artistId: model.artistId,
    songId: model.songId,
    played: model.rounds.length,
    playedSongIds: model.rounds.filter((r) => r.artistId === model.artistId).map((r) => r.songId),
    playedSongs: model.rounds.map((r) => ({ artistId: r.artistId, songId: r.songId })),
    deadline: model.deadline,
    bets: model.bets,
    answers,
    demo: model.demo && { phase: model.demo.phase, coins: model.demo.coins, bets: model.demo.bets },
    sync: model.sync && {
      startedAt: model.sync.startedAt,
      offsetMs: model.sync.offsetMs,
      durationMs: timelineOf(model)?.durationMs ?? null,
      // 光った記録は開示のあとも見せ、残りの出現は知らせない（払い戻しは発光によらない。例外62）
      ended: model.sync.ended || model.phase === "revealed",
      glows: model.sync.glows.map(({ wordId, at }) => ({ wordId, at })),
      glowIdsDistinct: true,
    },
    alarmAt: model.phase === "betting" ? model.deadline! + GRACE_MS : syncAlarm(model),
    peek: {
      phase: model.phase,
      teams: model.teams.map((id) => ({
        id,
        name: teamName(id),
        memberCount: model.members.filter((member) => member.teamId === id).length,
      })),
    },
  };
}

/**
 * 最終結果として許される値。最高配当は、当たったチップのうちオッズがいちばん高いものを最初に出した曲で、そのオッズのワードを
 * 当てたチームの全部（同点はみな出す）。チームとワードの組ごとに1つで、ワードはデータセットの並び、同じワードはチームの並び順。
 * 1曲でいちばん増えたのは、曲ごとの増減（正のもの）のいちばん大きいもの。どちらも、曲をまたいで同じ値なら先の曲を採る。
 * 1曲の増減が同じ曲の中で並んだときの選び方は決まっていないので、どれも許す。
 */
function finalAllowed(model: State): FinalAllowed {
  const shown = model.phase === "finished" || model.phase === "closed";
  if (!shown) return { shown, bestHits: [], bestRound: [] };
  const hits = model.rounds.flatMap((r, round) => r.hits.map((h) => ({ ...h, artistId: r.artistId, round })));
  const topOdds = Math.max(0, ...hits.map((h) => h.odds));
  const firstHitRound = Math.min(...hits.filter((h) => h.odds === topOdds).map((h) => h.round));
  const top = hits.filter((h) => h.odds === topOdds && h.round === firstHitRound);
  const artistId = top[0]?.artistId ?? null;
  const bestHits = (datasetOf(artistId)?.words ?? []).flatMap((word) =>
    model.teams
      .filter((teamId) => top.some((h) => h.wordId === word.id && h.teamId === teamId))
      .map((teamId) => ({ teamId, artistId: artistId!, wordId: word.id, odds: topOdds })),
  );
  const gains = model.rounds.flatMap((r, round) =>
    r.deltas.filter(([, delta]) => delta > 0).map(([teamId, delta]) => ({ teamId, delta, round: round + 1 })),
  );
  const topGain = Math.max(0, ...gains.map((g) => g.delta));
  const firstGainRound = Math.min(...gains.filter((g) => g.delta === topGain).map((g) => g.round));
  const bestRound = gains.filter((g) => g.delta === topGain && g.round === firstGainRound);
  return { shown, bestHits, bestRound };
}

/** 計画から、1歩ごとの期待する観察を出す。 */
export function expectedOf(plan: Plan): Expected[] {
  let model = initialState(plan.settings);
  return plan.steps.map((action) => {
    const r = step(model, action);
    model = r.state;
    return { out: r.out, result: r.result, view: project(model), accepted: r.accepted, final: finalAllowed(model) };
  });
}

// ---- 履歴の文法（Arrange） ----

/** 1歩の意図。kind で操作を選び、a〜c で相手、ワード、額などを選ぶ。具体的な操作は resolve がモデルの局面から決める。 */
export type Intent = { kind: string; a: number; b: number; c: number; d: boolean };
export type History = { settings: number; intents: Intent[] };

/**
 * 司会者を1人に限ること、チームを2〜5つにすること、チームなしで参加できることの出どころ。requirements.md にも
 * 12/8 の決定として書いてある。
 */
export const DECIDED_12_8 =
  "docs/requirements.md の 12/8 決定（司会者モードの状態、F17、未決事項 20・24）と docs/screens.md の司会者モード（司会者はルームに1人だけ、チームは2〜5つ、チームなしの参加）";

/** 進める操作を多めに引いて、曲の流れの奥まで届くようにする。 */
export const KINDS = [
  "go",
  "go",
  "go",
  "go",
  "go",
  "go",
  "go",
  "go",
  "go",
  "go",
  "join",
  "place",
  "place",
  "place",
  "place",
  "resend",
  "undo",
  "undo",
  "reundo",
  "admin",
  "stale",
  "update",
  "tick",
  "alarm",
  "restore",
  "demo",
  "stranger",
  "host",
] as const;
/** room-core のオラクルだけが足す操作。 */
export const CORE_KINDS = ["refuse", "inUse", "auth", "crowd", "restoreBad"] as const;

const SETTINGS: Settings[] = [
  { initialCoins: 500, songCount: 5, betSeconds: 15 },
  { initialCoins: 1000, songCount: 10, betSeconds: 20 },
  { initialCoins: 1500, songCount: 15, betSeconds: 30 },
];
/** 同じ名前、数字で終わる名前、上限ちょうどの名前、2単位の文字（絵文字）で上限ちょうどの名前、上限より1つ短い名前。 */
const NICKNAMES = ["たろう", "たろう2", "abcdefghijkl", "🎤🎤🎤🎤🎤🎤", "x", "abcdefghijk"];

/** 作った履歴の1歩。省いた引数は 0 と false。 */
export const intent = (kind: string, a = 0, b = 0, c = 0, d = false): Intent => ({ kind, a, b, c, d });
/** 2人（t1 と t2）が入って開始し、歌手 A の1曲目（盤面は 夏、涙、自転車。答えは 夏 と 自転車）で受付中にする（開始の前に司会者モードをオンにするので、7つの操作）。 */
export const OPENING = [
  intent("go"),
  intent("join", 0, 1, 1),
  intent("go", 1),
  intent("go"),
  intent("go"),
  intent("go"),
];
/** 受付中に、1人目が 夏（当たり）に 50、2人目が 涙（外れ）に 100 を置く（2つの操作）。 */
export const BETS = [intent("place", 0, 0, 1), intent("place", 1, 1, 2)];

export const ADMIN_KINDS: AdminAction["kind"][] = [
  "updateSettings",
  "addTeam",
  "startGame",
  "changeArtist",
  "showTitle",
  "betStart",
  "abort",
  "reveal",
  "undo",
  "nextSong",
  "final",
  "end",
  "playAgain",
  "close",
  "demoStart",
  "demoReveal",
  "demoRetry",
  "demoEnd",
  // 足した種類は最後に並べる（作った履歴の番号を変えない）
  "removeTeam",
  "syncStart",
  "syncAdjust",
  "syncReset",
  "manualGlow",
  "syncEnd",
];
const intentArb = (kinds: readonly string[]) =>
  fc.record({
    kind: fc.constantFrom(...kinds),
    a: fc.nat({ max: 20 }),
    // 司会者の操作の種類は b と c で選ぶので、最後の種類まで届くようにする
    b: fc.nat({ max: ADMIN_KINDS.length - 1 }),
    c: fc.nat({ max: ADMIN_KINDS.length - 1 }),
    d: fc.boolean(),
  });
export const historyArb = (kinds: readonly string[], maxLength: number): fc.Arbitrary<History> =>
  fc.record({
    settings: fc.nat({ max: SETTINGS.length - 1 }),
    intents: fc.array(intentArb(kinds), { maxLength, size: "max" }),
  });

const ARTISTS = [...DATASETS.map((dataset) => dataset.artist.id), "nope"];
const pick = <T>(list: readonly T[], n: number): T => list[n % list.length]!;

/** まだ流していない曲（なければ undefined）。 */
const unplayedSong = (model: State) =>
  datasetOf(model.artistId)?.songs.find(
    (song) => !model.rounds.some((r) => r.artistId === model.artistId && r.songId === song.id),
  )?.id;

/** 意図と局面から、司会者の操作を1つ作る。 */
function adminAction(model: State, kind: AdminAction["kind"], i: Intent): AdminAction {
  const songs = [
    ...(datasetOf(model.artistId)?.songs.map((x) => x.id) ?? []),
    ...DATASETS.flatMap((dataset) => dataset.songs.map((x) => x.id)),
    "nope",
  ];
  switch (kind) {
    // 操作の種類は i.b で選ぶので、中身は i.c で選ぶ（どの項目、どの歌手、どの曲にも届くように）
    case "updateSettings": {
      const key = pick(["initialCoins", "songCount", "betSeconds"] as const, i.c);
      return { kind, settings: { [key]: pick(SETTINGS, Math.floor(i.c / 3))[key] } };
    }
    case "changeArtist":
      return { kind, artistId: pick(ARTISTS, i.c) };
    case "showTitle":
    case "nextSong":
      return { kind, songId: pick(songs, i.c) };
    case "syncAdjust":
      return { kind, deltaMs: pick(SYNC_STEPS, i.c) };
    case "manualGlow":
      return { kind, wordId: pick([...boardOf(model.artistId, model.songId), "nope"], i.c) };
    default:
      return { kind };
  }
}

/** 進める操作: いまの局面の次に進む操作を選ぶ（受け付けられないこともある）。 */
function progress(model: State, i: Intent): Step | null {
  const host = 0;
  if (model.members.length === 0) return { t: "join", nickname: pick(NICKNAMES, i.a), team: pick(model.teams, i.b) };
  const go = (action: AdminAction): Step => ({ t: "admin", member: host, action, stale: false });
  if (model.demo) return go({ kind: i.d || model.demo.phase === "practiceRevealed" ? "demoEnd" : "demoReveal" });
  switch (model.phase) {
    case "lobby":
      return i.a % 4 === 0
        ? { t: "join", nickname: pick(NICKNAMES, i.b), team: pick(model.teams, i.c) }
        : go({ kind: "startGame" });
    case "waiting": {
      const song = unplayedSong(model);
      if (model.rounds.length >= model.settings.songCount) return go({ kind: "end" });
      if (!model.artistId || !song) {
        return go({ kind: "changeArtist", artistId: model.artistId === ARTISTS[0] ? ARTISTS[1]! : ARTISTS[0]! });
      }
      return go({ kind: "showTitle", songId: song });
    }
    case "titleShown":
      return go({ kind: "betStart" });
    case "betting":
      // 締切時刻 + 猶予のちょうど、1ms 前、少しあと
      return { t: "tick", to: model.deadline! + GRACE_MS + pick([0, -1, 5000], i.a) };
    case "locked": {
      // 同期を始める（a が奇数）か開示する。歌唱中は、次のアラームの時刻のちょうど、1ms 前、少しあとへ進め、
      // 時刻が来ていればアラームを鳴らす（a が 3 の倍数なら開示する）
      if (!model.sync) return go({ kind: i.a % 2 === 1 ? "syncStart" : "reveal" });
      const alarm = syncAlarm(model);
      if (alarm === null || i.a % 3 === 0) return go({ kind: "reveal" });
      return model.now >= alarm ? { t: "alarm" } : { t: "tick", to: alarm + pick([0, -1, 500], i.b) };
    }
    case "revealed": {
      if (model.rounds.length >= model.settings.songCount) return go({ kind: "final" });
      const song = unplayedSong(model);
      return song
        ? go({ kind: "nextSong", songId: song })
        : go({ kind: "changeArtist", artistId: model.artistId === ARTISTS[0] ? ARTISTS[1]! : ARTISTS[0]! });
    }
    case "finished":
      return go({ kind: i.a % 3 === 0 ? "close" : i.a % 3 === 1 ? "undo" : "playAgain" });
    case "closed":
      return null;
  }
}

/** 計画: 意図をモデルの局面に沿って具体的な操作にする。参加者がいないと送れない操作は落とす。 */
export function resolve(history: History): Plan {
  const settings = SETTINGS[history.settings]!;
  let model = initialState(settings);
  const steps: Step[] = [];
  const opIds: string[] = [];
  /** 送った取り消し（操作番号と外すチップ）。送り直しに使う。 */
  const undos: { opId: string; target: string }[] = [];
  for (const [n, i] of history.intents.entries()) {
    const member = model.members.length > 0 ? i.a % model.members.length : -1;
    const words = model.demo
      ? [...DEMO_BOARD, "a-summer"]
      : [...(datasetOf(model.artistId)?.words.map((w) => w.id) ?? []), "zzz"];
    let action: Step | null = null;
    switch (i.kind) {
      case "go":
        action = progress(model, i);
        break;
      case "join":
        // t1〜t9（t6 からはないチーム）と、どのチームにも入らない（null）
        action = { t: "join", nickname: pick(NICKNAMES, i.b), team: i.c % 10 === 9 ? null : `t${(i.c % 10) + 1}` };
        break;
      case "host":
        if (member >= 0) {
          const how = i.b % 3;
          action = { t: "host", member, on: how !== 2, takeover: how === 1 };
        }
        break;
      case "crowd":
        action = { t: "crowd", count: 50 };
        break;
      case "stranger":
        action = { t: "stranger", start: model.members.length === 0, team: `t${(i.c % 9) + 1}` };
        break;
      case "place":
        if (member >= 0) {
          const opId = `o${n}`;
          opIds.push(opId);
          action = { t: "place", member, opId, word: pick(words, i.b), amount: pick(CHIP_AMOUNTS, i.c) };
        }
        break;
      case "resend":
        // 置いたチップと同じ操作番号でもう一度（自分のものか、ほかの人のもの）
        if (member >= 0 && opIds.length > 0) {
          action = {
            t: "place",
            member,
            opId: pick(opIds, i.b),
            word: pick(words, i.c),
            amount: pick(CHIP_AMOUNTS, i.c),
          };
        }
        break;
      case "undo":
        if (member >= 0) {
          // 自分の最後のチップ、ほかのチップ、ない操作番号
          const mine = (model.demo ?? model).bets.findLast((b) => b.member === member)?.opId;
          const target = i.d && mine ? mine : pick([...opIds, "nope"], i.b);
          action = { t: "undo", member, opId: `u${n}`, target };
          undos.push({ opId: `u${n}`, target });
        }
        break;
      case "reundo":
        // 送った取り消しと同じ操作番号と外すチップで、もう一度（自分のものか、ほかの人のもの）
        if (member >= 0 && undos.length > 0) action = { t: "undo", member, ...pick(undos, i.b) };
        break;
      case "admin":
      case "stale":
        if (member >= 0) {
          const kind = pick(ADMIN_KINDS, i.b);
          // 古い版番号は、ひとつ前か、まだ来ていない先の版番号
          const stale = i.kind === "stale";
          action = {
            t: "admin",
            member,
            action: adminAction(model, kind, i),
            stale,
            ...(stale && i.d ? { ahead: true } : {}),
          };
        }
        break;
      case "demo":
        if (member >= 0) {
          const kind = model.demo ? pick(["demoReveal", "demoRetry", "demoEnd"] as const, i.b) : "demoStart";
          action = { t: "admin", member, action: { kind }, stale: false };
        }
        break;
      case "update":
        if (member >= 0) {
          action = {
            t: "update",
            member,
            ...(i.d ? { nickname: pick(NICKNAMES, i.b) } : {}),
            ...(i.c % 3 === 0 ? {} : { team: i.c % 9 === 8 ? null : `t${(i.c % 9) + 1}` }),
          };
        }
        break;
      case "tick":
        action = { t: "tick", to: model.now + pick([1000, GRACE_MS, 60_000, EMPTY_MS, STALE_MS], i.b) };
        break;
      case "alarm":
        action = { t: "alarm" };
        break;
      case "restore":
        action = { t: "restore" };
        break;
      case "refuse":
        if (member >= 0) {
          const messages: ClientMessage[] = [
            { type: "bet.place", opId: `r${n}`, wordId: pick(words, i.b), amount: pick(CHIP_AMOUNTS, i.c) },
            { type: "bet.undo", opId: `r${n}`, target: pick([...opIds, "nope"], i.c) },
            { type: "member.update", nickname: pick(NICKNAMES, i.c) },
            { type: "admin", expectedVersion: model.version, action: adminAction(model, pick(ADMIN_KINDS, i.c), i) },
            { type: "host.claim", takeover: i.d },
            { type: "host.release" },
          ];
          action = { t: "refuse", member, message: pick(messages, i.b) };
        }
        break;
      case "inUse":
        action = { t: "inUse", idleMs: pick([0, EMPTY_MS - 1, EMPTY_MS, STALE_MS - 1, STALE_MS], i.b) };
        break;
      case "auth":
        if (member >= 0) action = { t: "auth", member, good: i.d };
        break;
      case "restoreBad":
        action = { t: "restoreBad", corrupt: pick(CORRUPTIONS, i.b) };
        break;
    }
    // 進める操作は、送る人が司会者になってから送る（司会者はルームに1人だけ）。司会者でない人の操作が断られるのを
    // 見るため、「admin」の意図で d が立っていれば、代わらずにそのまま送る。「stale」の意図の d は先の版番号に使うので、
    // c が 16 以上なら代わらずに送る（版番号より先に notHost で断るのを見る。中身には c の小さいほうでも届く）
    const asIs = i.kind === "admin" ? i.d : i.kind === "stale" && i.c >= 16;
    if (action?.t === "admin" && action.member >= 0 && model.host !== action.member && !asIs) {
      const claim: Step = { t: "host", member: action.member, on: true, takeover: true };
      steps.push(claim);
      model = step(model, claim).state;
    }
    if (action) {
      steps.push(action);
      model = step(model, action).state;
    }
  }
  return { settings, steps };
}

// ---- 駆動（Act） ----

/** 本物のルームの入口（src/server/room/service/room-core.ts）と、置いてあるものの検査（service/stored.ts）。オラクルが駆動の中で読み込んで渡す。 */
type Production = {
  createRoomCore: typeof createRoomCore;
  restoreRoomCore: typeof restoreRoomCore;
  parseStored: typeof parseStored;
  datasetsOf: typeof datasetsOf;
};

/** ルームを作ったときに一緒に置くデータの版と、そのあと上げた版（1つ目のデータセットを外した）。 */
const DATA_VERSION = "作ったときの版";
const sourceOf = (loaded: readonly Dataset[], upgraded: boolean): DatasetSource =>
  upgraded ? { version: "上げた版", datasets: loaded.slice(1) } : { version: DATA_VERSION, datasets: loaded };

/** 本物のルームと、DO が置いてあるものを読むときの検査。読み込みで投げた例外も観察にするため、駆動の中で呼ぶ。 */
export const loadProduction = async (): Promise<Production> => ({
  ...(await import("../../src/server/room/service/room-core")),
  ...(await import("../../src/server/room/service/stored")),
});

/**
 * キーの並びをそろえた JSON。DO から読むときの検査（stored.ts）はキーを並べ替えて返すので、保存の中身が同じかは並びによらずに比べる。
 */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, inner: unknown) =>
    typeof inner === "object" && inner !== null && !Array.isArray(inner)
      ? Object.fromEntries(
          Object.entries(inner).toSorted(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
        )
      : inner,
  );

/** 戻したものがルームか（undefined などほかの値は、戻せない印としても、戻したルームとしても認めない）。 */
const isRoomCore = (value: unknown): value is RoomCore =>
  typeof value === "object" && value !== null && typeof (value as { handle?: unknown }).handle === "function";

/** 本物の RoomCore を動かす人。メンバーは参加順の番号で呼ぶ。 */
export class Room {
  readonly memberIds: string[] = [];
  readonly tokens: string[] = [];
  readonly clock: FakeClock;
  core: RoomCore;
  /** 置いてある保存（最後に書いたもの）。 */
  stored: string;
  /** ルームを作ったときに一緒に置いたデータ（版とデータセット。DO の create）。 */
  readonly data: string;
  /** 戻すたびに、データの版を上げたあとか、読み込み済みのデータセットをそのまま使ったか。 */
  readonly reloads: { upgraded: boolean; reused: boolean }[] = [];
  /** データの新しい版を上げたか（上げたあとは、どの戻しも新しい版のもとで起きる）。 */
  private upgraded = false;
  /** 保存しようとしたときの、保存の要否と、置いてあるものと同じだったか（操作ごとに足していく）。 */
  readonly commits: { dirty: boolean; same: boolean }[] = [];
  /** 直前の1歩で送ったメッセージ（読み替える前のもの）。 */
  raw: Outgoing[] = [];
  private readonly deps: RoomDeps;
  private readonly production: Production;

  constructor(production: Production, settings: Settings) {
    this.production = production;
    // 偽物は外の境界（時計と ID）だけ（test/fakes.ts）。時計はモデルと同じ時刻から始める
    const { clock, deps } = roomDeps(DATASETS, START_NOW);
    this.clock = clock;
    this.deps = deps;
    this.core = production.createRoomCore(deps, { code: "1234", settings });
    // 作ったルームはすぐ書く（DO の create）
    this.stored = canonical(this.core.save());
    this.data = canonical({ version: DATA_VERSION, datasets: deps.datasets });
  }

  /** メッセージを観察の形にする。メンバーの ID は参加順の番号に読み替える。 */
  normalize(out: readonly Outgoing[]): Msg[] {
    this.raw.push(...out);
    return out.map(({ to, message }) => {
      const dest = to === "all" ? "all" : this.memberIds.indexOf(to.memberId);
      switch (message.type) {
        case "room.snapshot":
          return { to: dest, type: message.type, phase: message.view.phase };
        case "bet.applied": {
          const op = message.op.kind === "place" ? { kind: "place", bet: this.bet(message.op.bet) } : message.op;
          return { to: dest, type: message.type, op, teamId: message.teamId, coins: message.coins, demo: message.demo };
        }
        case "bet.rejected":
          return { to: dest, type: message.type, opId: message.opId, reason: message.reason };
        case "admin.accepted":
          return { to: dest, type: message.type };
        case "admin.rejected":
          return { to: dest, type: message.type, version: message.version, reason: message.reason };
        case "host.busy":
          return { to: dest, type: message.type, hostId: this.memberIds.indexOf(message.hostId) };
        default:
          return { to: dest, type: "other", raw: message };
      }
    });
  }

  private bet(b: { opId: string; memberId: string; teamId: string; wordId: string; amount: number }) {
    return {
      opId: b.opId,
      member: this.memberIds.indexOf(b.memberId),
      teamId: b.teamId,
      wordId: b.wordId,
      amount: b.amount,
    };
  }

  view(): ViewProjection {
    return { ...this.scene(this.core.view()), alarmAt: this.core.alarmAt(), peek: this.core.peek() };
  }

  /** 局面を観察の形にする。メンバーの ID は参加順の番号に読み替える。 */
  private scene(v: RoomView): SceneProjection {
    return {
      phase: v.phase,
      version: v.version,
      settings: v.settings,
      teams: v.teams,
      members: v.members.map((member) => ({
        id: this.memberIds.indexOf(member.id),
        nickname: member.nickname,
        teamId: member.teamId,
      })),
      hostId: v.hostId === null ? null : this.memberIds.indexOf(v.hostId),
      artistId: v.artistId,
      songId: v.songId,
      played: v.played,
      playedSongIds: v.playedSongIds,
      playedSongs: v.playedSongs,
      deadline: v.deadline,
      bets: v.bets.map((b) => this.bet(b)),
      answers: v.answers,
      demo: v.demo && { phase: v.demo.phase, coins: v.demo.coins, bets: v.demo.bets.map((b) => this.bet(b)) },
      sync: v.sync && {
        startedAt: v.sync.startedAt,
        offsetMs: v.sync.offsetMs,
        durationMs: v.sync.durationMs,
        ended: v.sync.ended,
        glows: v.sync.glows.map(({ wordId, at }) => ({ wordId, at })),
        glowIdsDistinct: new Set(v.sync.glows.map((glow) => glow.id)).size === v.sync.glows.length,
      },
    };
  }

  /**
   * DO と同じく、操作のたびに変わっていれば保存する（保存先は JSON の文字列。DO の SQLite を通したのと同じ）。
   * 変わっていなくても保存を作って、置いてあるものと同じかを `commits` に残す（save は保存の要否を変えない）。
   */
  private commit(out: Msg[]): { out: Msg[]; result: null } {
    const { dirty } = this.core;
    const payload = canonical(this.core.save());
    this.commits.push({ dirty, same: payload === this.stored });
    this.stored = payload;
    return { out, result: null };
  }

  /**
   * 置いてある保存から戻す（DO が起きたとき）。戻したときに締めた分は、次に保存するまで置いてあるものに入らない。
   * `upgrade` なら、その前にデータの新しい版を上げる（そのあとの戻しも、新しい版のもとで起きる）。
   */
  restore(upgrade = false): void {
    this.upgraded ||= upgrade;
    const { upgraded } = this;
    // DO と同じく、置いてあるものは形を確かめ、一緒に置いたデータからこのルームのデータセットを決めてから戻す（service/stored.ts）
    const stored = this.production.parseStored({ saved: JSON.parse(this.stored), touchedAt: this.clock.now });
    const current = sourceOf(this.deps.datasets, upgraded);
    const own = this.production.datasetsOf(JSON.parse(this.data), current);
    const restored = stored && own && this.production.restoreRoomCore({ ...this.deps, datasets: own }, stored.saved);
    if (!restored) throw new Error("保存したルームを戻せなかった");
    this.reloads.push({ upgraded, reused: own === current.datasets });
    this.core = restored;
  }

  /** 壊した保存から戻してみる。戻せたかだけを返し、いまのルームはそのまま。 */
  restoreBroken(corrupt: Corruption): string | null {
    const saved = JSON.parse(this.stored);
    const layer = (corrupt.startsWith("demo") ? saved.demo : saved.room) as {
      machine: { version: string };
      status: string;
    } | null;
    if (layer && (corrupt === "roomVersion" || corrupt === "demoVersion")) layer.machine.version = "0";
    if (layer && (corrupt === "roomStatus" || corrupt === "demoStatus")) layer.status = "done";
    if (corrupt === "noMachine") delete saved.room.machine;
    const data = corrupt === "noData" ? { version: DATA_VERSION } : JSON.parse(this.data);
    // 前の版のデータで、オッズが1以下のワードがある（いまの検査に通らない）
    if (corrupt === "brokenData") {
      data.version = "前の版";
      data.datasets[0].words[0].odds = 0.5;
    }
    // 戻すときと同じデータの版のもとで確かめる（版を上げたあとなら、一緒に置いたデータを検査し直す）
    const own = this.production.datasetsOf(data, sourceOf(this.deps.datasets, this.upgraded));
    // 戻せない保存は null（undefined などほかの値は、戻せない印として認めない）
    const restored = own && this.production.restoreRoomCore({ ...this.deps, datasets: own }, saved);
    return restored === null ? null : isRoomCore(restored) ? "ok" : String(restored);
  }

  /** 1歩を本物に通して、送ったメッセージと戻り値を返す。 */
  run(action: Step): { out: Msg[]; result: unknown } {
    if (action.t !== "crowd") this.raw = [];
    const { core } = this;
    const by = (member: number) => this.memberIds[member]!;
    switch (action.t) {
      case "join": {
        const r = core.join({ nickname: action.nickname, teamId: action.team });
        if ("error" in r) return { out: [], result: r.error };
        this.memberIds.push(r.pass.memberId);
        this.tokens.push(r.pass.token);
        return { ...this.commit(this.normalize(r.out)), result: this.memberIds.length - 1 };
      }
      case "crowd": {
        const results: unknown[] = [];
        for (let i = 0; i < action.count; i++) {
          const r = this.run({ t: "join", nickname: `c${i}`, team: "t1" });
          results.push(typeof r.result === "number" ? "ok" : r.result);
        }
        return { out: [], result: results.filter((r, i) => results.indexOf(r) === i) };
      }
      case "place":
        return this.commit(
          this.normalize(
            core.handle(by(action.member), {
              type: "bet.place",
              opId: action.opId,
              wordId: action.word,
              amount: action.amount as 10,
            }),
          ),
        );
      case "undo":
        return this.commit(
          this.normalize(
            core.handle(by(action.member), { type: "bet.undo", opId: action.opId, target: action.target }),
          ),
        );
      case "update": {
        const message: ClientMessage = {
          type: "member.update",
          ...(action.nickname ? { nickname: action.nickname } : {}),
          ...(action.team === undefined ? {} : { teamId: action.team }),
        };
        return this.commit(this.normalize(core.handle(by(action.member), message)));
      }
      case "admin": {
        // 端末は、受け取った局面の版番号を付けて送る。古い操作は、ひとつ前の版番号（まだ 0 なら先の版番号）にする
        const { version } = core.view();
        const expectedVersion = action.stale ? (action.ahead || version === 0 ? version + 1 : version - 1) : version;
        return this.commit(
          this.normalize(core.handle(by(action.member), { type: "admin", expectedVersion, action: action.action })),
        );
      }
      case "host":
        return this.commit(
          this.normalize(
            core.handle(
              by(action.member),
              action.on ? { type: "host.claim", takeover: action.takeover } : { type: "host.release" },
            ),
          ),
        );
      case "tick":
        this.clock.now = Math.max(this.clock.now, action.to);
        return { out: [], result: null };
      case "alarm":
        return this.commit(this.normalize(core.deadline()));
      case "restore":
        this.restore();
        return { out: [], result: null };
      case "refuse":
        return { out: this.normalize(core.refuse(by(action.member), action.message)), result: null };
      case "stranger": {
        const message: ClientMessage = action.start
          ? { type: "admin", expectedVersion: core.view().version, action: { kind: "startGame" } }
          : { type: "member.update", teamId: action.team };
        return this.commit(this.normalize(core.handle("nobody", message)));
      }
      case "inUse":
        return {
          out: [],
          result: { inUse: core.inUse(action.idleMs), idleLimit: core.idleLimit(), phase: core.phase },
        };
      case "auth": {
        // DO の接続と同じく、合言葉が通った端末にだけ今の局面（snapshot）を送る
        const ok = core.authenticate(by(action.member), action.good ? this.tokens[action.member]! : "wrong");
        const message = ok ? core.snapshot() : null;
        // 局面でない知らせが来たら、そのまま見せて食い違いにする
        const snapshot = message?.type === "room.snapshot" ? this.scene(message.view) : message;
        return { out: [], result: { ok, snapshot } };
      }
      case "restoreBad":
        return { out: [], result: this.restoreBroken(action.corrupt) };
    }
  }
}
