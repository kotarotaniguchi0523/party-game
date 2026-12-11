/**
 * DO の保存先に置く形と、読むときの検査。読んだ値はここで形を確かめてから中に入れ、内側では型を信じる。
 */
import * as v from "valibot";
import { checkDataset } from "../../../shared/dataset";
import type { Dataset } from "../../../shared/dataset";
import { SavedRoomSchema } from "../usecase/saved";
import type { SavedRoom } from "../usecase/saved";
import type { DatasetSource } from "./ports";
import { StoredMarkSchema } from "./room-log";
import type { StoredMark } from "./room-log";

/**
 * 局面（`room`）。`touchedAt` は部屋番号を空けるかの目安にする最後の操作の時刻、`mark` は最後にログに書いた局面
 * （room-log.ts。置くようにする前に保存したルームにはない）、`rev` は配った局面の番号。
 */
export type Stored = { saved: SavedRoom; touchedAt: number; mark?: StoredMark; rev?: number };
/** ルームを作ったときのデータセットとその版（`data`）。作るときに1回だけ置き、新しい版が出てもこれを使う。 */
export type StoredData = { version: string; datasets: readonly Dataset[] };

const StoredSchema = v.object({
  saved: SavedRoomSchema,
  touchedAt: v.number(),
  mark: v.optional(StoredMarkSchema),
  rev: v.optional(v.number()),
});
const StoredDataSchema = v.object({ version: v.string(), datasets: v.array(v.unknown()) });

/** 置いてある局面。形が合わなければ null。 */
export function parseStored(input: unknown): Stored | null {
  const parsed = v.safeParse(StoredSchema, input);
  return parsed.success ? parsed.output : null;
}

/**
 * 置いてあるデータの、このルームのデータセット。いまの版で作ったルームは、読み込み済みのデータ（とそこから作った機械）を
 * 使い回す。前の版のデータは検査し直す。形が合わなければ null。
 */
export function datasetsOf(input: unknown, current: DatasetSource): readonly Dataset[] | null {
  const parsed = v.safeParse(StoredDataSchema, input);
  if (!parsed.success) return null;
  if (parsed.output.version === current.version) return current.datasets;
  const checks = parsed.output.datasets.map((dataset) => checkDataset(dataset));
  return checks.every((check) => check.ok) ? checks.map((check) => check.dataset) : null;
}
