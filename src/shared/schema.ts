import * as v from "valibot";

/** 部屋番号は 4 桁の数字 */
export const RoomCode = v.pipe(v.string(), v.regex(/^\d{4}$/));

// 中身はゲームの設定を決めるときに詰める（いまは形だけ）
export const CreateRoomInput = v.object({
  initialCoins: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1)), 100),
  songs: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1)), 5),
  timeLimitSec: v.optional(v.pipe(v.number(), v.integer(), v.minValue(5)), 20),
});

export const JoinInput = v.object({
  code: RoomCode,
  nickname: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(20)),
  team: v.pipe(v.string(), v.minLength(1), v.maxLength(20)),
});
