import * as v from "valibot";
import type { Dataset } from "./dataset";
import { ChipSchema, NicknameSchema, RoomCodeSchema, SettingsSchema, SYNC_STEPS } from "./rules";
import type { Settings } from "./rules";

// ルームの中の値の形。ルームの保存を読むとき（src/server/room/usecase/saved.ts）にこれで確かめ、内側では型を信じる。
// 端末へ出ていく形（RoomView、ServerMessage）は型のまま

const IdSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(64));

/** ルームの局面。 */
export const PhaseSchema = v.picklist([
  "lobby",
  "waiting",
  "titleShown",
  "betting",
  "locked",
  "revealed",
  "finished",
  "closed",
]);
export type Phase = v.InferOutput<typeof PhaseSchema>;

/** チーム（番号と名前）。局面に載せるときは残高を足す（`Team`）。 */
export const TeamSchema = v.object({ id: IdSchema, name: v.string() });
/** `coins` はいま使える残高（賭けた分はもう引いてある）。 */
export type Team = v.InferOutput<typeof TeamSchema> & { coins: number };
/**
 * メンバー1人が端末1台。ニックネームの文字数は入口（NicknameSchema）で確かめてあるので、ここでは空でないことだけ。
 * `teamId` が null のメンバーはどのチームにも入らない（司会だけをする人）。賭けはできない。
 */
export const MemberSchema = v.object({
  id: IdSchema,
  nickname: v.pipe(v.string(), v.minLength(1)),
  teamId: v.nullable(IdSchema),
});
export type Member = v.InferOutput<typeof MemberSchema>;
/** チップ1枚。 */
export const BetSchema = v.object({
  opId: IdSchema,
  memberId: IdSchema,
  teamId: IdSchema,
  wordId: IdSchema,
  amount: v.number(),
});
export type Bet = v.InferOutput<typeof BetSchema>;
/** `payouts` はチームごとの払い戻し（賭けた分を含む）、`deltas` はその曲での増減（払い戻し − 賭けた合計）。 */
export type RoundResult = { answers: string[]; payouts: Record<string, number>; deltas: Record<string, number> };
/** 最高配当の1つ: 当てたチームとワード。 */
export const BestHitSchema = v.object({ teamId: IdSchema, artistId: IdSchema, wordId: IdSchema, odds: v.number() });
export type BestHit = v.InferOutput<typeof BestHitSchema>;
export type FinalStats = {
  /**
   * 当たった中でいちばん高いオッズを、最初に出した曲で、そのオッズのワードを当てたチームの全部（同点のチームはみな出す）。
   * 1つのチームとワードの組は1つだけ。ワードはデータセットの並び、同じワードはチームの並び順。当たりがなければ空。
   */
  bestHits: BestHit[];
  /** 1曲でいちばん増やしたチーム。 */
  bestRound: { teamId: string; delta: number; round: number } | null;
};
/** デモの局面。 */
export const DemoPhaseSchema = v.picklist(["practicing", "practiceRevealed"]);
export type DemoView = {
  phase: v.InferOutput<typeof DemoPhaseSchema>;
  /** チームごとの練習用の残高。 */
  coins: Record<string, number>;
  bets: Bet[];
};
/** 画面に出す局面。デモを開いているあいだは、本番の局面の代わりにデモの局面を出す。 */
export type Stage = Phase | DemoView["phase"];
/** デモの局面か。 */
export const isDemoStage = (stage: Stage): stage is DemoView["phase"] =>
  stage === "practicing" || stage === "practiceRevealed";

declare const SERVER_TIME: unique symbol;
/**
 * サーバーの時計の時刻（ミリ秒）。端末の時計（Date.now）の値は入らない。
 * [time/server-time] 端末の時刻を入れると型が合わない。なぜ: 端末の時計はずれていて、締め切りを端末の時計で決めると人によって締め切りが変わる。
 * 代わりに: サーバーでは serverTime(now) で作り、端末では atoms.serverNow(offset) で読む（例: src/client/atoms.ts）。
 */
export type ServerTime = number & { readonly [SERVER_TIME]: true };
/** サーバーの時計で読んだ時刻を ServerTime にする（サーバーの時計を受け取る側だけが呼ぶ）。 */
export const serverTime = (ms: number): ServerTime => ms as ServerTime;

/** 同じ ID の発光は重ねない（例外58）。`at` はいちばん明るくなる時刻。 */
type GlowView = { id: string; wordId: string; at: ServerTime };
/** 曲の位置は、端末が `startedAt` と `offsetMs` から出す。`durationMs` はタイムラインがなければ null。 */
export type SyncView = {
  startedAt: ServerTime;
  offsetMs: number;
  durationMs: number | null;
  ended: boolean;
  glows: GlowView[];
};

export type RoomView = {
  code: string;
  /** 局面か歌手が変わるたびに1つ上がる。司会者の操作の二重押しを防ぐ。 */
  version: number;
  phase: Phase;
  settings: Settings;
  teams: Team[];
  members: Member[];
  artistId: string | null;
  /** いまの曲（titleShown から revealed まで）。 */
  songId: string | null;
  /** 開示まで済んだ曲の数。画面のラウンドの番号は端末がここから出す。 */
  played: number;
  /** 開示まで済んだ曲。もう選べない。 */
  playedSongIds: string[];
  /** 開示まで済んだ曲を、歌手をまたいで流した順に。 */
  playedSongs: { artistId: string; songId: string }[];
  /** 締切時刻（サーバーの時計、ミリ秒）。betting のときだけ。 */
  deadline: ServerTime | null;
  /** いまの曲に置かれたチップ（betting、locked、revealed）。 */
  bets: Bet[];
  /** いまの曲の正解ワードの ID。revealed のときだけ（端末のデータセットには答えがない）。 */
  answers: string[] | null;
  /** finished と closed のときだけ。 */
  final: FinalStats | null;
  /** デモを開いているあいだだけ。下にある本番の局面は変わらない。 */
  demo: DemoView | null;
  /** いま司会者モードをオンにしているメンバー。ルームに1人だけ。誰もいなければ null。 */
  hostId: string | null;
  /** 同期を始めてから、次の曲名を出すか中断するまで。 */
  sync: SyncView | null;
};

/** 参加証が合わない、またはルームがなくなったときの WebSocket の close コード。端末はつなぎ直さない。 */
export const CLOSE_REFUSED = 4001;

/** 受け付けた賭けの操作: チップを置いた（置いたチップ）か、外した（取り消しの操作番号と、外したチップの操作番号）。 */
export type BetOp = { kind: "place"; bet: Bet } | { kind: "undo"; opId: string; target: string };
export type BetRejectReason = "insufficient" | "closed" | "notYours" | "invalid";
/** `notHost` は、送った人がいまの司会者でない（司会者はルームに1人だけ）。 */
export type AdminRejectReason = "stale" | "invalid" | "notHost";

export type ServerMessage =
  /** ルームが使うデータセット（答えは抜いてある）。つないだときに、最初の局面より先に送る。 */
  | { type: "room.data"; datasets: Dataset[] }
  /** `rev` は局面の番号 */
  | { type: "room.snapshot"; serverNow: ServerTime; view: RoomView; rev?: number }
  /** `base` からの差分。`glows` は増えた発光 */
  | {
      type: "room.patch";
      serverNow: ServerTime;
      base: number;
      rev: number;
      view: Partial<RoomView>;
      glows?: GlowView[];
    }
  | { type: "bet.applied"; op: BetOp; teamId: string; coins: number; demo: boolean }
  | { type: "bet.rejected"; opId: string; reason: BetRejectReason }
  /** 司会者の操作を受け付けた。結果は全員への局面で届くので、送った人にだけ「待たなくてよい」と知らせる。 */
  | { type: "admin.accepted" }
  | { type: "admin.rejected"; version: number; reason: AdminRejectReason }
  /** 司会者モードをオンにしようとしたが、ほかの人（`hostId`）がオンにしている。代わるなら takeover を付けて送り直す。 */
  | { type: "host.busy"; hostId: string };

/** 参加証。端末の localStorage に置き、つなぎ直しに使う。 */
export const PassSchema = v.object({ code: RoomCodeSchema, memberId: IdSchema, token: IdSchema });
export type Pass = v.InferOutput<typeof PassSchema>;

const kind = <const K extends string, E extends v.ObjectEntries = {}>(name: K, entries = {} as E) =>
  v.object({ kind: v.literal(name), ...entries });

const AdminActionSchema = v.variant("kind", [
  kind("updateSettings", { settings: v.partial(SettingsSchema) }),
  kind("addTeam"),
  kind("removeTeam"),
  kind("startGame"),
  kind("changeArtist", { artistId: IdSchema }),
  kind("showTitle", { songId: IdSchema }),
  kind("betStart"),
  kind("abort"),
  kind("reveal"),
  kind("undo"),
  kind("nextSong", { songId: IdSchema }),
  kind("final"),
  kind("end"),
  kind("playAgain"),
  kind("close"),
  kind("demoStart"),
  kind("demoReveal"),
  kind("demoRetry"),
  kind("demoEnd"),
  kind("syncStart"),
  kind("syncAdjust", { deltaMs: v.picklist(SYNC_STEPS) }),
  kind("syncReset"),
  kind("manualGlow", { wordId: IdSchema }),
  kind("syncEnd"),
]);
export type AdminAction = v.InferOutput<typeof AdminActionSchema>;

export const ClientMessageSchema = v.variant("type", [
  v.object({ type: v.literal("bet.place"), opId: IdSchema, wordId: IdSchema, amount: ChipSchema }),
  v.object({ type: v.literal("bet.undo"), opId: IdSchema, target: IdSchema }),
  v.object({
    type: v.literal("member.update"),
    nickname: v.optional(NicknameSchema),
    /** null はどのチームにも入らない。 */
    teamId: v.optional(v.nullable(IdSchema)),
  }),
  v.object({ type: v.literal("admin"), expectedVersion: v.number(), action: AdminActionSchema }),
  /** 司会者モードをオンにする。ほかの人がオンなら、`takeover` のときだけ代わる。 */
  v.object({ type: v.literal("host.claim"), takeover: v.boolean() }),
  /** 司会者モードをオフにする。 */
  v.object({ type: v.literal("host.release") }),
]);
export type ClientMessage = v.InferOutput<typeof ClientMessageSchema>;

/** `teamId` が null なら、どのチームにも入らずに参加する（司会だけをする人）。 */
export const JoinRoomInputSchema = v.object({
  code: RoomCodeSchema,
  nickname: NicknameSchema,
  teamId: v.nullable(IdSchema),
});

export type RoomPeek = { phase: Phase; teams: { id: string; name: string; memberCount: number }[] };
export type JoinRoomResult = { pass: Pass } | { error: "notFound" | "started" | "full" | "invalid" };
