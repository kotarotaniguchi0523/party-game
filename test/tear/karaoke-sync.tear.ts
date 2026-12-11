/**
 * 歌唱中の同期の、端末とルームのあいだのモデル（tear）。組み立ては room-net.ts。
 * 司会者が同期を始め、補正し、手で光らせ、開示して取り消すあいだに、時計が進み、網が切れたり、ルームが休止から起きたり、
 * 保存が失敗したりする。どの出現も1回だけ光ること（発光の ID が重ならないこと）は、いつでも確かめる。曲の終わりまで
 * 歌い切ったら、どの出現も光っている。網が空いて、どの端末もつながっているときに、端末の見ている同期とカードの回数が
 * ルームの保存と同じかを確かめる。
 *
 * 流し方: pnpm test:tear（bun が要る）
 */
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type { Choice } from "@anomaly/tear/mbt";
import * as atoms from "../../src/client/atoms";
import type { AdminAction, RoomView } from "../../src/shared/protocol";
import { SYNC_STEPS } from "../../src/shared/rules";
import { datasets } from "../datasets";
import { drain, netAct, netChoices, openNet, quiet, savedView } from "./room-net";
import type { Net, NetAct } from "./room-net";

const SEATS = ["alice", "alice2", "bob"] as const;
type Seat = (typeof SEATS)[number];
/** `behind` は、最後のアラームが保存に失敗して、時計に追いついていない（本番はランタイムがアラームをやり直す）。 */
type App = Net<Seat> & { behind: boolean };
const WORDS = ["a-summer", "a-tears", "a-bike"] as const;
const OCCURRENCES = datasets[0]!.songs.find((song) => song.id === "a1")!.timeline!.occurrences.length;
/** 時計を一度に進める幅。光り始め（山の2秒前）の内と外の両方に止まる。 */
const STEPS_MS = [500, 1500, 4000] as const;

/** アリス（チーム1、司会者）とボブ（チーム2）が入り、曲A1 の賭けを締めたルーム。 */
async function open(): Promise<App> {
  const net = await openNet(
    [
      ["alice", "t1"],
      ["bob", "t2"],
    ],
    SEATS,
    (seat) => (seat === "bob" ? "bob" : "alice"),
  );
  const app = Object.assign(net, { behind: false });
  const alice = app.terminals.alice.link.store;
  alice.set(atoms.setHostMode, true);
  drain(app);
  for (const action of [
    { kind: "startGame" },
    { kind: "changeArtist", artistId: "artist-a" },
    { kind: "showTitle", songId: "a1" },
    { kind: "betStart" },
  ] as const) {
    alice.set(atoms.admin, action);
    drain(app);
  }
  for (let i = 0; i < 10 && alice.get(atoms.phase) !== "locked"; i += 1) {
    app.now += 12_000;
    await app.service.alarm();
    drain(app);
  }
  if (alice.get(atoms.phase) !== "locked") throw new Error("組み立てで賭けを締められなかった");
  return app;
}

/** 同じルームで司会者が同期を始め、はじめの2つの出現（3秒、同じ時刻）が光り始めて、まだ山の前にいるところ。 */
async function openGlowing(): Promise<App> {
  const app = await open();
  app.terminals.alice.link.store.set(atoms.admin, { kind: "syncStart" });
  drain(app);
  app.now += 1500;
  await app.service.alarm();
  drain(app);
  return app;
}

type Act = NetAct<Seat> | { op: "admin"; seat: Seat; action: AdminAction } | { op: "advance"; ms: number };

/** 歌唱のまわりで司会者が押せる操作。ルームが断るものも混ぜる。 */
const ADMIN_ACTIONS: readonly AdminAction[] = [
  { kind: "syncStart" },
  ...SYNC_STEPS.map((deltaMs) => ({ kind: "syncAdjust", deltaMs }) as const),
  { kind: "syncReset" },
  { kind: "manualGlow", wordId: "a-summer" },
  { kind: "syncEnd" },
  { kind: "reveal" },
  { kind: "undo" },
];

type SyncSnap = { glows: string[]; offsetMs: number; ended: boolean } | null;
type Snap = {
  quiet: boolean;
  /** 光り始めたが、まだいちばん明るくなっていない発光の数。 */
  unsung: number;
  server: { phase: string; version: number; sync: SyncSnap; counts: Record<string, number> };
  terminals: Record<
    Seat,
    {
      connection: string;
      phase: string | undefined;
      version: number | undefined;
      sync: SyncSnap;
      counts: Record<string, number>;
    }
  >;
};

const syncOf = (view: RoomView | null): SyncSnap =>
  view?.sync
    ? { glows: view.sync.glows.map((glow) => glow.id), offsetMs: view.sync.offsetMs, ended: view.sync.ended }
    : null;
/** ワードごとの発光の回数（ID の数）。 */
const countsOf = (view: RoomView | null): Record<string, number> =>
  Object.fromEntries(
    WORDS.map((wordId) => [
      wordId,
      new Set(view?.sync?.glows.filter((g) => g.wordId === wordId).map((g) => g.id)).size,
    ]),
  );

const roomHost = (openApp: () => Promise<App>) =>
  host<App, Act, null, Snap>({
    open: openApp,
    act: async (app, a) => {
      switch (a.op) {
        case "advance":
          app.now += a.ms;
          // 保存できなければ投げる。本番はランタイムがアラームをやり直す（ここでは次の advance がやり直す）
          try {
            await app.service.alarm();
            app.behind = false;
          } catch {
            app.behind = true;
          }
          return null;
        case "admin":
          app.terminals[a.seat].link.store.set(atoms.admin, a.action);
          return null;
        default:
          await netAct(app, a);
          return null;
      }
    },
    observe: (app) => {
      const server = savedView(app);
      const terminals = Object.fromEntries(
        SEATS.map((seat) => {
          const { store } = app.terminals[seat].link;
          const view = store.get(atoms.snapshot);
          const counts = Object.fromEntries(
            WORDS.map((wordId) => [wordId, store.get(atoms.cardGlow(wordId))?.count ?? 0]),
          );
          return [
            seat,
            {
              connection: store.get(atoms.connection),
              phase: store.get(atoms.phase),
              version: store.get(atoms.version),
              sync: syncOf(view),
              counts,
            },
          ];
        }),
      ) as Snap["terminals"];
      return {
        // 保存から戻した局面は、いまの時刻まで時計を進めたもの。アラームが保存に失敗したあとや、時刻を過ぎたアラームがまだ鳴っていない（本番はすぐ鳴る）ときは、まだ届いていなくてよい
        quiet: quiet(app) && !app.behind && !(app.alarmAt !== null && app.alarmAt <= app.now),
        unsung: server.sync?.glows.filter((glow) => glow.at > app.now).length ?? 0,
        server: { phase: server.phase, version: server.version, sync: syncOf(server), counts: countsOf(server) },
        terminals,
      };
    },
  });
const room = roomHost(open);
const glowingRoom = roomHost(openGlowing);

const karaokeTest = (testId: string, roomOf: typeof room) =>
  test<Act, { failing: boolean; hostEnded: boolean }, { room: typeof room }>({
    id: testId,
    maxSteps: 30,
    concurrency: 2,
    hosts: { room: roomOf },
    state: () => ({ failing: false, hostEnded: false }),
    choices(w): Choice<Act>[] {
      // 光り始めてから山までの2秒のあいだは、先へ送る補正と開示と取り消しと、その送信を多めに選ぶ（ここで出現の番号が入れ替わる）
      const { unsung, server } = w.snapshots.room;
      // 開示のあいだは発光が見えないので、取り消しまで続ける
      const rush = unsung > 0 || server.phase === "revealed" ? 20 : 1;
      const out: Choice<Act>[] = netChoices(w.apps.room, w.state.failing).map((pick) =>
        "action" in pick && (pick.action.op === "up" || pick.action.op === "down")
          ? { ...pick, weight: (pick.weight ?? 1) * rush }
          : pick,
      );
      for (const action of ADMIN_ACTIONS) {
        const forward =
          action.kind === "syncAdjust" ? action.deltaMs > 0 : action.kind === "reveal" || action.kind === "undo";
        out.push(choice<Act>({ op: "admin", seat: "alice", action }, forward ? 2 * rush : 2));
      }
      out.push(choice<Act>({ op: "admin", seat: "alice2", action: { kind: "reveal" } }));
      // 歌っているあいだは時計を細かく進め、光り始めの2秒を跳び越さない
      const singing = w.snapshots.room.server.sync?.ended === false;
      for (const ms of STEPS_MS) out.push(choice<Act>({ op: "advance", ms }, singing && ms === STEPS_MS[0] ? 6 : 2));
      return out;
    },
    act(w, a) {
      if (a.op === "failWrites") w.state.failing = a.on;
      // 司会者が歌唱を終えたら、歌い切ったかは見ない
      if (a.op === "admin" && a.action.kind === "syncEnd") w.state.hostEnded = true;
      w.hosts.room.send(a);
    },
    check(w) {
      const snap = w.snapshots.room;
      const glows = snap.server.sync?.glows ?? [];
      assert(new Set(glows).size === glows.length, "glow-once", `server glows ${glows.join(",")}`);
      if (snap.server.phase === "locked" && snap.server.sync?.ended && !w.state.hostEnded) {
        const sung = glows.filter((id) => id.startsWith("o")).toSorted();
        const all = Array.from({ length: OCCURRENCES }, (_, i) => `o${i}`).toSorted();
        expect(sung, "every-occurrence-glowed").toEqual(all);
      }
      for (const seat of SEATS) {
        const t = snap.terminals[seat];
        if (snap.quiet && t.connection === "live") {
          expect(t.phase, `phase-match-server:${seat}`).toEqual(snap.server.phase);
          expect(t.version, `version-match-server:${seat}`).toEqual(snap.server.version);
          expect(t.sync, `sync-match-server:${seat}`).toEqual(snap.server.sync);
          if (t.sync && (t.phase === "locked" || t.phase === "revealed")) {
            expect(t.counts, `card-counts-match-server:${seat}`).toEqual(snap.server.counts);
          }
        }
      }
    },
  });

export const karaokeSync = karaokeTest("karaoke-sync", room);
/** 光り始めから山までの2秒から始める（補正で出現の順が入れ替わり、開示を取り消すところ）。 */
export const karaokeSyncGlowing = karaokeTest("karaoke-sync-glowing", glowingRoom);
