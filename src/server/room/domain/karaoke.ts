/** 歌唱中の同期（F24〜F28）。同期開始の時刻を曲の0秒とし、時刻が来た出現を発光にする。 */
import * as v from "valibot";
import type { Timeline } from "../../../shared/dataset";
import { GLOW_LEAD_MS, MANUAL_GLOW_LIMIT } from "../../../shared/rules";

/** `at` はいちばん明るくなる時刻。 */
const GlowSchema = v.object({ id: v.string(), wordId: v.string(), at: v.number() });

/** `offsetMs` が正なら曲の位置を先へ進める。`next` は次に知らせる出現の番号。 */
export const SyncSchema = v.object({
  startedAt: v.number(),
  offsetMs: v.number(),
  next: v.number(),
  glows: v.array(GlowSchema),
  ended: v.boolean(),
});
export type Sync = v.InferOutput<typeof SyncSchema>;

const peakOf = (sync: Sync, atMs: number) => sync.startedAt + atMs - sync.offsetMs;

const occurrenceId = (index: number) => `o${index}`;
const MANUAL_PREFIX = "m";

/** 知らせた出現は、補正で位置を戻しても知らせ直さない（未決事項39）。変わらなければ同じ値を返す。 */
function advance(sync: Sync, timeline: Timeline | undefined, now: number): Sync {
  if (sync.ended || timeline === undefined) return sync;
  const rest = timeline.occurrences.slice(sync.next);
  const waiting = rest.findIndex(({ atMs }) => peakOf(sync, atMs) - GLOW_LEAD_MS > now);
  const due = waiting === -1 ? rest : rest.slice(0, waiting);
  const ended = now >= peakOf(sync, timeline.durationMs);
  if (due.length === 0 && !ended) return sync;
  const alreadyGlowed = new Set(sync.glows.map((glow) => glow.id));
  const glows = due
    .map(({ wordId, atMs }, index) => ({ id: occurrenceId(sync.next + index), wordId, at: peakOf(sync, atMs) }))
    .filter((glow) => !alreadyGlowed.has(glow.id));
  return { ...sync, next: sync.next + due.length, glows: [...sync.glows, ...glows], ended };
}

/** 次のアラームの時刻。 */
export function nextAlarm(sync: Sync, timeline: Timeline | undefined): number | null {
  if (sync.ended || timeline === undefined) return null;
  const upcoming = timeline.occurrences[sync.next];
  const end = peakOf(sync, timeline.durationMs);
  return upcoming === undefined ? end : Math.min(peakOf(sync, upcoming.atMs) - GLOW_LEAD_MS, end);
}

// 司会者の操作と時計。受け付けないときは null

export const beginSinging = (sync: Sync | null, timeline: Timeline | undefined, now: number): Sync | null =>
  sync === null ? advance({ startedAt: now, offsetMs: 0, next: 0, glows: [], ended: false }, timeline, now) : null;

export const adjustOffset = (
  sync: Sync | null,
  timeline: Timeline | undefined,
  deltaMs: number,
  now: number,
): Sync | null =>
  sync === null || sync.ended ? null : advance({ ...sync, offsetMs: sync.offsetMs + deltaMs }, timeline, now);

export const resetOffset = (sync: Sync | null, timeline: Timeline | undefined, now: number): Sync | null =>
  sync === null || sync.offsetMs === 0 ? null : adjustOffset(sync, timeline, -sync.offsetMs, now);

/** 手動発光は、同期を終えたあともできる（例外55）。 */
export function glowWord(sync: Sync | null, wordId: string, now: number): Sync | null {
  if (sync === null) return null;
  const manual = sync.glows.filter((glow) => glow.id.startsWith(MANUAL_PREFIX)).length;
  return manual >= MANUAL_GLOW_LIMIT
    ? null
    : { ...sync, glows: [...sync.glows, { id: `${MANUAL_PREFIX}${manual}`, wordId, at: now }] };
}

export function withdrawUnsung(sync: Sync | null, now: number): Sync | null {
  if (sync === null) return null;
  const sung = sync.glows.filter((glow) => glow.at <= now);
  const unsungOccurrences = sync.glows.flatMap((glow) => (glow.at > now ? [Number(glow.id.slice(1))] : []));
  return { ...sync, next: Math.min(sync.next, ...unsungOccurrences), glows: sung };
}

export const endSinging = (sync: Sync | null): Sync | null =>
  sync === null || sync.ended ? null : { ...sync, ended: true };

export function clockTo(sync: Sync | null, timeline: Timeline | undefined, now: number): Sync | null {
  const next = sync && advance(sync, timeline, now);
  return next === sync ? null : next;
}
