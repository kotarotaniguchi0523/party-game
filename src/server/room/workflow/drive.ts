/**
 * 機械を `transition()` で値から進める。受け付けなければ null。進めた先が context の決まりを破っていたら投げる
 * （サービスが保存してある状態に戻す）。
 */
import { initialTransition, isUnhandled, transition } from "xstate";
import type { EventFromLogic, SnapshotFrom } from "xstate";
import type { Dataset } from "../../../shared/dataset";
import type { AdminAction } from "../../../shared/protocol";
import type { Settings } from "../../../shared/rules";
import { keepsLedgerRules } from "../domain/ledger";
import { keepsRoomRules } from "../domain/room";
import { demoMachine } from "./demo-machine";
import { createRoomMachine } from "./room-machine";
import type { RoomMachine } from "./room-machine";

export type RoomSnapshot = SnapshotFrom<RoomMachine>;
export type DemoSnapshot = SnapshotFrom<typeof demoMachine>;
export type RoomEvent = EventFromLogic<RoomMachine>;
export type DemoEvent = EventFromLogic<typeof demoMachine>;

/** ルームの機械はデータセットだけで決まるので、起きるたびに作らず、データセットの組ごとに1つ作る。 */
const machines = new WeakMap<readonly Dataset[], RoomMachine>();
export function machineFor(datasets: readonly Dataset[]): RoomMachine {
  const made = machines.get(datasets);
  if (made) return made;
  const machine = createRoomMachine(datasets);
  machines.set(datasets, machine);
  return machine;
}

/** 決まりを破った状態は渡さない。機械の遷移が決まりを守っていれば、ここで投げることはない。 */
function lawful<S extends { context: C }, C>(snapshot: S, keeps: (context: C) => boolean): S {
  if (keeps(snapshot.context)) return snapshot;
  throw new Error("room rules broken");
}

/** 作ったばかりのルームの局面。 */
export const startRoom = (datasets: readonly Dataset[], init: { code: string; settings: Settings }): RoomSnapshot =>
  initialTransition(machineFor(datasets), init)[0];

/** 本番の機械にイベントを通したときの次の状態。どの遷移も受け付けなければ null。 */
export function stepRoom(datasets: readonly Dataset[], room: RoomSnapshot, event: RoomEvent): RoomSnapshot | null {
  const result = transition(machineFor(datasets), room, event);
  return isUnhandled(room, result) ? null : lawful(result[0], keepsRoomRules);
}

/** 練習を始める（デモの機械を起こす）。 */
export const startDemo = (teamIds: string[]): DemoSnapshot => initialTransition(demoMachine, { teamIds })[0];

/** デモの機械にイベントを通したときの次の状態。デモを開いていないか、どの遷移も受け付けなければ null。 */
export function stepDemo(demo: DemoSnapshot | null, event: DemoEvent): DemoSnapshot | null {
  if (demo === null) return null;
  const result = transition(demoMachine, demo, event);
  return isUnhandled(demo, result) ? null : lawful(result[0], keepsLedgerRules);
}

/** デモを開いたままでも本番の機械に通す操作。受け付けるかは本番の機械が局面で決める。 */
export const DURING_DEMO: ReadonlySet<AdminAction["kind"]> = new Set(["startGame", "undo", "addTeam"]);

/** デモの機械が受ける司会者の操作。ほかは本番の機械に通す。 */
export type DemoAction = Extract<AdminAction, { kind: "demoStart" | "demoReveal" | "demoRetry" | "demoEnd" }>;

/** 司会者の操作を本番の機械のイベントにする。`kind` を `type` に読み替え、時刻で決まる操作に時計の値を添える。 */
export function adminEvent(action: Exclude<AdminAction, DemoAction>, now: number): RoomEvent {
  switch (action.kind) {
    case "updateSettings":
      return { type: action.kind, settings: action.settings };
    case "changeArtist":
      return { type: action.kind, artistId: action.artistId };
    case "showTitle":
    case "nextSong":
      return { type: action.kind, songId: action.songId };
    case "betStart":
    case "reveal":
    case "syncStart":
    case "syncReset":
      return { type: action.kind, now };
    case "syncAdjust":
      return { type: action.kind, deltaMs: action.deltaMs, now };
    case "manualGlow":
      return { type: action.kind, wordId: action.wordId, now };
    default:
      return { type: action.kind };
  }
}
