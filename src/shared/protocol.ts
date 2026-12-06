import * as v from "valibot";
import type { Dataset } from "./dataset";
import { ChipSchema, NicknameSchema, RoomCodeSchema, SettingsSchema } from "./rules";
import type { Settings } from "./rules";

export type Phase = "lobby" | "waiting" | "titleShown" | "betting" | "locked" | "revealed" | "finished" | "closed";

/** `coins` はいま使える残高（賭けた分はもう引いてある）。 */
export type Team = { id: string; name: string; coins: number };
/** メンバー1人が端末1台。 */
export type Member = { id: string; nickname: string; teamId: string };
/** チップ1枚。 */
export type Bet = { opId: string; memberId: string; teamId: string; wordId: string; amount: number };
/** `payouts` はチームごとの払い戻し（賭けた分を含む）、`deltas` はその曲での増減（払い戻し − 賭けた合計）。 */
export type RoundResult = { answers: string[]; payouts: Record<string, number>; deltas: Record<string, number> };
export type FinalStats = {
  /** 当たった中でいちばんオッズが高かったワード。 */
  bestHit: { teamId: string; artistId: string; wordId: string; odds: number } | null;
  /** 1曲でいちばん増やしたチーム。 */
  bestRound: { teamId: string; delta: number; round: number } | null;
};
export type DemoView = {
  phase: "practicing" | "practiceRevealed";
  /** チームごとの練習用の残高。 */
  coins: Record<string, number>;
  bets: Bet[];
};
/** 画面に出す局面。デモを開いているあいだは、本番の局面の代わりにデモの局面を出す。 */
export type Stage = Phase | DemoView["phase"];
/** デモの局面か。 */
export const isDemoStage = (stage: Stage): stage is DemoView["phase"] =>
  stage === "practicing" || stage === "practiceRevealed";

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
  /** 締切時刻（サーバーの時計、ミリ秒）。betting のときだけ。 */
  deadline: number | null;
  /** いまの曲に置かれたチップ（betting、locked、revealed）。 */
  bets: Bet[];
  /** いまの曲の正解ワードの ID。revealed のときだけ（端末のデータセットには答えがない）。 */
  answers: string[] | null;
  /** finished と closed のときだけ。 */
  final: FinalStats | null;
  /** デモを開いているあいだだけ。下にある本番の局面は変わらない。 */
  demo: DemoView | null;
};

/** 参加証が合わない、またはルームがなくなったときの WebSocket の close コード。端末はつなぎ直さない。 */
export const CLOSE_REFUSED = 4001;

type BetOp = { kind: "place"; bet: Bet } | { kind: "undo"; opId: string; target: string };
export type BetRejectReason = "insufficient" | "closed" | "notYours" | "invalid";
export type AdminRejectReason = "stale" | "invalid";

export type ServerMessage =
  /** ルームが使うデータセット（答えは抜いてある）。つないだときに、最初の局面より先に送る。 */
  | { type: "room.data"; datasets: Dataset[] }
  | { type: "room.snapshot"; serverNow: number; view: RoomView }
  | { type: "bet.applied"; op: BetOp; teamId: string; coins: number; demo: boolean }
  | { type: "bet.rejected"; opId: string; reason: BetRejectReason }
  /** 司会者の操作を受け付けた。結果は全員への局面で届くので、送った人にだけ「待たなくてよい」と知らせる。 */
  | { type: "admin.accepted" }
  | { type: "admin.rejected"; version: number; reason: AdminRejectReason };

const IdSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(64));
/** 参加証。端末の localStorage に置き、つなぎ直しに使う。 */
export const PassSchema = v.object({ code: RoomCodeSchema, memberId: IdSchema, token: IdSchema });
export type Pass = v.InferOutput<typeof PassSchema>;

const kind = <const K extends string, E extends v.ObjectEntries = {}>(name: K, entries = {} as E) =>
  v.object({ kind: v.literal(name), ...entries });

const AdminActionSchema = v.variant("kind", [
  kind("updateSettings", { settings: v.partial(SettingsSchema) }),
  kind("addTeam"),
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
]);
export type AdminAction = v.InferOutput<typeof AdminActionSchema>;

export const ClientMessageSchema = v.variant("type", [
  v.object({ type: v.literal("bet.place"), opId: IdSchema, wordId: IdSchema, amount: ChipSchema }),
  v.object({ type: v.literal("bet.undo"), opId: IdSchema, target: IdSchema }),
  v.object({
    type: v.literal("member.update"),
    nickname: v.optional(NicknameSchema),
    teamId: v.optional(IdSchema),
  }),
  v.object({ type: v.literal("admin"), expectedVersion: v.number(), action: AdminActionSchema }),
]);
export type ClientMessage = v.InferOutput<typeof ClientMessageSchema>;

export const JoinRoomInputSchema = v.object({ code: RoomCodeSchema, nickname: NicknameSchema, teamId: IdSchema });

export type RoomPeek = { phase: Phase; teams: { id: string; name: string; memberCount: number }[] };
export type JoinRoomResult = { pass: Pass } | { error: "notFound" | "started" | "full" | "invalid" };
