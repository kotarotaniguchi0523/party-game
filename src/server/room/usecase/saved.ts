/**
 * ルームの保存の形。Durable Object の SQLite に JSON で置く。機械の部分は XState の `getPersistedSnapshot` で作り、
 * `restoreActor` で戻す（actor は動かさず、スナップショットだけを取り出す）。読み書きそのもの（I/O）はサービスがする。
 */
import * as v from "valibot";
import type { Snapshot } from "xstate";
import { restoreActor } from "xstate/persist";
import type { Dataset } from "../../../shared/dataset";
import { DemoPhaseSchema, PhaseSchema } from "../../../shared/protocol";
import { LedgerSchema } from "../domain/ledger";
import { RoomContextSchema } from "../domain/room";
import { demoMachine } from "../workflow/demo-machine";
import { machineFor } from "../workflow/drive";
import type { RoomState } from "./commands";

/** 機械の保存（`getPersistedSnapshot`）。中身は XState のもので、機械の版は `machine.version` に入る。 */
type Persisted = { status: string; machine?: { id: string; version: string } };
/** DO の SQLite に JSON で置く形。参加証の合言葉、取り消し用の点数、デモまで入る。 */
export type SavedRoom = {
  /** 司会者の操作の版番号（RoomView.version）。 */
  version: number;
  room: Persisted;
  demo: Persisted | null;
  tokens: Record<string, string>;
  /** 司会者モードの人。足す前の保存にはないので、ないときは誰もいない（null）。 */
  host?: string | null;
};

/**
 * 機械の保存を読むときの形。局面と context を確かめ、XState が足す項目（historyValue、children など）はそのまま通す。
 * 機械の版はここでは確かめない（違う版の保存を捨てるのは fromSaved。XState が版を比べる）。
 */
const persistedSchema = <TValue extends v.GenericSchema, TContext extends v.GenericSchema>(
  id: string,
  value: TValue,
  context: TContext,
) =>
  v.looseObject({
    status: v.literal("active"),
    value,
    context,
    machine: v.object({ id: v.literal(id), version: v.string() }),
  });

/** 保存（SavedRoom）を読むときの形。DO の保存先から読んだ値は、これを通してから戻す。 */
export const SavedRoomSchema = v.object({
  version: v.number(),
  room: persistedSchema("room", PhaseSchema, RoomContextSchema),
  demo: v.nullable(persistedSchema("demo", DemoPhaseSchema, LedgerSchema)),
  tokens: v.record(v.string(), v.string()),
  host: v.optional(v.nullable(v.string())),
});

/** 保存する形にする。`datasets` はルームを作ったときのもの。 */
export function toSaved({ room, demo, tokens, version, host }: RoomState, datasets: readonly Dataset[]): SavedRoom {
  return {
    version,
    host,
    room: machineFor(datasets).getPersistedSnapshot(room),
    demo: demo && demoMachine.getPersistedSnapshot(demo),
    tokens,
  };
}

/**
 * 保存した形から戻す。`datasets` にはルームを作ったときのデータセットを渡す。
 * 機械の版が違う保存や、局面にならない保存は戻さずに null（ルームはなかったことになる）。ルームは長く残らないので、
 * 違う版の保存は移し替えずに捨てる。版（`machine.version`）が違うか、ない保存は、XState が error の局面にして戻す。
 */
export function fromSaved(datasets: readonly Dataset[], saved: SavedRoom): RoomState | null {
  const room = restoreActor(machineFor(datasets), saved.room as Snapshot<unknown>).getSnapshot();
  const demo = saved.demo && restoreActor(demoMachine, saved.demo as Snapshot<unknown>).getSnapshot();
  const active = room.status === "active" && (demo === null || demo.status === "active");
  return active ? { room, demo, tokens: saved.tokens, version: saved.version, host: saved.host ?? null } : null;
}
