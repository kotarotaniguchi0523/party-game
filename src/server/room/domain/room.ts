/**
 * ルームのドメイン: context の形と決まり（Valibot のスキーマ）と、機械やユースケースが使う純粋な計算
 * （名前の付け方、開示した曲の記録と最終結果、部屋番号を使い直してよいか、参加証の確かめ）。
 * I/O も XState も読まない。
 */
import * as v from "valibot";
import type { Dataset, Song } from "../../../shared/dataset";
import { BestHitSchema, MemberSchema, TeamSchema } from "../../../shared/protocol";
import type { BestHit, FinalStats, Member, Phase, RoundResult } from "../../../shared/protocol";
import { NICKNAME_MAX, RoomCodeSchema, SettingsSchema } from "../../../shared/rules";
import { SyncSchema } from "./karaoke";
import { keepsLedgerRules, LedgerEntries } from "./ledger";
import type { Ledger } from "./ledger";

const Coins = v.record(v.string(), v.number());

/** 開示した1曲から、流した曲の印と最終結果に要るものだけ。 */
const RoundRecordSchema = v.object({
  artistId: v.string(),
  songId: v.string(),
  /** その曲でいちばん高いオッズの当たりを当てたチームとワードの全部（当たりがなければ空）。 */
  bestHits: v.array(BestHitSchema),
  bestGain: v.nullable(v.object({ teamId: v.string(), delta: v.number() })),
});
type RoundRecord = v.InferOutput<typeof RoundRecordSchema>;

/** 開示の前の点数。開示の取り消しで戻す。 */
const BeforeRevealSchema = v.object({ coins: Coins, rounds: v.array(RoundRecordSchema) });
export type BeforeReveal = v.InferOutput<typeof BeforeRevealSchema>;

/**
 * ルームの context の決まりを守っているか。保存を読むとき（下のスキーマ）と、機械を進めるたび（workflow/drive.ts）に確かめる。
 * 引数の型は、スキーマの型が自分を参照しないよう、見る項目だけを書く。
 */
export function keepsRoomRules(
  context: Ledger & { teams: readonly { id: string }[]; members: readonly { teamId: string | null }[] },
): boolean {
  return (
    keepsLedgerRules(context) &&
    context.members.every((member) => member.teamId === null || context.teams.some((t) => t.id === member.teamId))
  );
}

/** ルームの context。決まり: 台帳の決まり（ledger.ts）と、メンバーはあるチームにいるか、どのチームにもいないこと。 */
export const RoomContextSchema = v.pipe(
  v.object({
    ...LedgerEntries,
    code: RoomCodeSchema,
    settings: SettingsSchema,
    teams: v.array(TeamSchema),
    members: v.array(MemberSchema),
    artistId: v.nullable(v.string()),
    /** 曲名を出してから開示まで（typestate で絞る）。 */
    songId: v.nullable(v.string()),
    /** 受付中だけ（typestate で絞る）。 */
    deadline: v.nullable(v.number()),
    /** 開示した曲。流した曲と最終結果はここから出す。 */
    rounds: v.array(RoundRecordSchema),
    /** 曲名を出す前の残高。曲名表示の取り消しで、救済で配った分も戻す。 */
    beforeTitle: Coins,
    /** 結果発表のあいだだけ（typestate で絞る）。 */
    beforeReveal: v.nullable(BeforeRevealSchema),
    /** 足す前の保存にはない。 */
    sync: v.optional(v.nullable(SyncSchema), null),
  }),
  v.check((context) => keepsRoomRules(context)),
);
export type RoomContext = v.InferOutput<typeof RoomContextSchema>;

export const team = (index: number): { id: string; name: string } => ({
  id: `t${index + 1}`,
  name: `チーム${index + 1}`,
});

/** 同じチームに同じ名前があれば後ろに番号を付ける（たろう2）。 */
export function uniqueName(members: readonly Member[], teamId: string | null, nickname: string): string {
  const taken = new Set(members.filter((member) => member.teamId === teamId).map((member) => member.nickname));
  let name = nickname;
  // 文字（コードポイント）ごとに分ける（文字列の for...of はコードポイントごとに回る）
  const chars: string[] = [];
  for (const char of nickname) chars.push(char);
  for (let n = 2; taken.has(name); n++) {
    // 番号を付けても文字数の上限（UTF-16 の単位で数える）に収まるよう、元の名前の後ろを削る。
    // 絵文字を途中で割らないよう、1文字（コードポイント）ずつ削る
    while (chars.join("").length + String(n).length > NICKNAME_MAX) chars.pop();
    name = `${chars.join("")}${n}`;
  }
  return name;
}

/**
 * その曲の最高配当: 当たったワードのうちいちばん高いオッズのものと、そこに賭けたチームの全部。
 * ワードはデータセットの並び、同じワードはチームの並び順（`teamIds`）で、1つのチームとワードの組は1つだけ。
 */
function bestHitsOf(bets: Ledger["bets"], dataset: Dataset, song: Song, teamIds: readonly string[]): BestHit[] {
  const answers = new Set(song.answers);
  const hit = dataset.words.filter((w) => answers.has(w.id) && bets.some((bet) => bet.wordId === w.id));
  const top = Math.max(...hit.map((w) => w.odds));
  return hit
    .filter((w) => w.odds === top)
    .flatMap((w) =>
      teamIds
        .filter((teamId) => bets.some((bet) => bet.wordId === w.id && bet.teamId === teamId))
        .map((teamId) => ({ teamId, artistId: dataset.artist.id, wordId: w.id, odds: w.odds })),
    );
}

export function roundRecord(
  context: RoomContext,
  dataset: Dataset,
  song: Song,
  deltas: RoundResult["deltas"],
): RoundRecord {
  const teamIds = context.teams.map((t) => t.id);
  // その曲でいちばん増やしたチーム（同じ増え方なら、deltas の並びで先のもの）
  const gain = firstHighest(Object.entries(deltas), ([, delta]) => delta);
  return {
    artistId: dataset.artist.id,
    songId: song.id,
    bestHits: bestHitsOf(context.bets, dataset, song, teamIds),
    bestGain: gain ? { teamId: gain[0], delta: gain[1] } : null,
  };
}

/** `score` がいちばん高いもののうち、先に並ぶもの。いちばん高い値が 0 以下なら undefined（増えていない、当たっていない）。 */
function firstHighest<T>(items: readonly T[], score: (item: T) => number): T | undefined {
  const top = Math.max(...items.map((item) => score(item)));
  return top > 0 ? items.find((item) => score(item) === top) : undefined;
}

/** 最高配当のオッズ（当たりがなければ 0）。 */
const topOdds = (hits: readonly BestHit[]) => hits[0]?.odds ?? 0;

/** 曲をまたいで同じ値のときは先の曲を採る（同じ曲の中の同点は、最高配当ではみな出す）。 */
export function finalStats(rounds: readonly RoundRecord[]): FinalStats {
  const gains = rounds.flatMap(({ bestGain }, index) => (bestGain ? [{ ...bestGain, round: index + 1 }] : []));
  return {
    bestHits: firstHighest(rounds, ({ bestHits }) => topOdds(bestHits))?.bestHits ?? [],
    bestRound: firstHighest(gains, ({ delta }) => delta) ?? null,
  };
}

/** これだけ操作がなければ、同じ部屋番号を新しいルームに使ってよい。 */
const STALE_MS = 12 * 60 * 60 * 1000;
/** 誰も入っていないルームは、これだけで番号を空ける（作るだけ作って番号を使い切られないように）。 */
const EMPTY_MS = 10 * 60 * 1000;

/** 最後の操作からこれだけたったルームは、もう使っていない。番号を空け、保存を消す。 */
export const idleLimit = (memberCount: number): number => (memberCount === 0 ? EMPTY_MS : STALE_MS);

/**
 * 部屋番号をまだ使っているか。`idleMs` は最後の操作からの時間。使っていなければ、同じ番号で新しいルームを作ってよい。
 * 閉じたルームは、番号はすぐに空けるが、保存は `idleLimit` まで残す（つないだままの端末が結果を見ている）。
 */
export const codeInUse = (phase: Phase, memberCount: number, idleMs: number): boolean =>
  phase !== "closed" && idleMs < idleLimit(memberCount);

/** 参加証の合言葉が、参加のときに渡したものと合うか。 */
export const authenticate = (tokens: Readonly<Record<string, string>>, memberId: string, token: string): boolean =>
  Object.hasOwn(tokens, memberId) && tokens[memberId] === token;
