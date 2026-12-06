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

/**
 * /room/$code の search。`?perf=1` のときだけ計測の表示を出す（docs/performance.md）。
 * ほかの値や形の崩れた値は、なかったものとして捨てる（経路をエラーにしない）。
 */
export const RoomSearchSchema = v.object({
  // 読めない値は「なし」に置き換える。valibot の fallback は置き換える値を引数で受けるので、undefined を渡す
  // oxlint-disable-next-line unicorn/no-useless-undefined
  perf: v.fallback(v.optional(v.literal(1)), undefined),
});
