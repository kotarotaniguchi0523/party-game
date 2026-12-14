/** 全員への局面を差分にして番号を付ける */
import type { RoomView, ServerMessage, SyncView } from "../../../shared/protocol";
import type { Outgoing } from "../usecase/commands";

/** 端末の局面と番号 */
export type Held = { shared: RoomView | null; rev: number };
export type Prepared = Held & { texts: { to: Outgoing["to"]; text: string }[] };
type Patch = { view: Partial<RoomView>; glows?: SyncView["glows"] };

// 局面は JSON の値だけ
const same = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right);

/** 発光が増えただけなら増えた分 */
function addedGlows(before: SyncView | null, after: SyncView | null): SyncView["glows"] | null {
  if (before === null || after === null || after.glows.length <= before.glows.length) return null;
  const kept = { ...after, glows: after.glows.slice(0, before.glows.length) };
  return same(before, kept) ? after.glows.slice(before.glows.length) : null;
}

/** 変わった項目。なければ null */
export function patchOf(before: RoomView, after: RoomView): Patch | null {
  const glows = addedGlows(before.sync, after.sync);
  const keys = (Object.keys(after) as (keyof RoomView)[]).filter(
    (key) => !same(before[key], after[key]) && (key !== "sync" || glows === null),
  );
  if (keys.length === 0 && glows === null) return null;
  const view = Object.fromEntries(keys.map((key) => [key, after[key]])) as Partial<RoomView>;
  return glows === null ? { view } : { view, glows };
}

export function heldOnWake(saved: RoomView, view: RoomView): RoomView | null {
  const patch = patchOf(saved, view);
  return patch === null || Object.keys(patch.view).length === 0 ? saved : null;
}

/** 送る文と、送ったあとの局面 */
export function prepare(out: readonly Outgoing[], held: Held): Prepared {
  let next = held;
  const texts = out.flatMap(({ to, message }) => {
    if (message.type !== "room.snapshot") return [{ to, text: JSON.stringify(message) }];
    if (to !== "all") return [{ to, text: JSON.stringify({ ...message, rev: next.rev }) }];
    const patch = next.shared === null ? null : patchOf(next.shared, message.view);
    if (next.shared !== null && patch === null) return [];
    const base = next.rev;
    next = { shared: message.view, rev: base + 1 };
    const sent: ServerMessage = patch
      ? { type: "room.patch", serverNow: message.serverNow, base, rev: next.rev, ...patch }
      : { ...message, rev: next.rev };
    return [{ to, text: JSON.stringify(sent) }];
  });
  return { texts, shared: next.shared, rev: next.rev };
}
