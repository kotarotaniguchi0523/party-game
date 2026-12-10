/**
 * ルームの URL（/room/$code）の部屋番号と search。経路（routes/room.$code.tsx）の params.parse と validateSearch に渡す。
 */
import { notFound } from "@tanstack/react-router";
import * as v from "valibot";
import { RoomCodeSchema } from "../shared/rules";

/** 確かめた部屋番号。ルームの経路へ移るときは、この型の番号を渡す（ただの文字列は渡せない）。 */
export const RoomCodeParamSchema = v.pipe(RoomCodeSchema, v.brand("RoomCode"));
export type RoomCode = v.InferOutput<typeof RoomCodeParamSchema>;

/** /room/$code の params.parse。4桁の数字でなければ、ルームの「見つかりません」を出させる。 */
export function parseRoomParams({ code }: { code: string }): { code: RoomCode } {
  const room = v.safeParse(RoomCodeParamSchema, code);
  if (!room.success) throw notFound();
  return { code: room.output };
}

/** トップの部屋番号の欄の名前（form の name）。 */
export const HOME_CODE_FIELD = "code";

/**
 * トップの部屋番号の欄に `input` を打ったときの、欄の値（全角の数字は半角にし、数字でない文字は捨て、4桁で切る）と、
 * 先にのぞいておくルームの部屋番号。のぞくのは、欄の値がいま（`current`）から変わって4桁がそろったときだけ
 * （4桁のまま数字でない文字を打っても、のぞき直さない）。
 */
export function typeRoomCode(current: string, input: string): { value: string; preload: RoomCode | null } {
  const value = input.normalize("NFKC").replaceAll(/\D/gu, "").slice(0, 4);
  const typed = v.safeParse(RoomCodeParamSchema, value);
  return { value, preload: value !== current && typed.success ? typed.output : null };
}

/**
 * /room/$code の search。`?perf=1` のときだけ計測の表示を出す。
 * ほかの値や形の崩れた値は、なかったものとして捨てる（経路をエラーにしない）。
 */
export const RoomSearchSchema = v.object({
  // 1 のときだけ 1。読めない値は「なし」にする
  perf: v.optional(
    v.pipe(
      v.unknown(),
      v.transform((value) => (value === 1 ? 1 : undefined)),
    ),
  ),
});
