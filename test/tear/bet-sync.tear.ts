/**
 * 賭けの局面の、端末とルームのあいだのモデル（tear）。組み立ては room-net.ts（本物のルームと本物の端末を偽の WebSocket でつなぐ）。
 * 網が空いて、どの端末もつながっているときに、端末の見ているチップと残高と局面が、ルームの保存と同じかを確かめる。
 * 手持ち（spendable）がマイナスにならないことは、いつでも確かめる。
 *
 * 流し方: pnpm test:tear（bun が要る）
 */
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type { Choice } from "@anomaly/tear/mbt";
import * as atoms from "../../src/client/atoms";
import type { AdminAction, RoomView } from "../../src/shared/protocol";
import type { Chip } from "../../src/shared/rules";
import { drain, ignore, netAct, netChoices, openNet, quiet, savedView } from "./room-net";
import type { Net, NetAct } from "./room-net";

/** 時計を一度に進める幅。賭けの時間（30秒）を3回で過ぎる。 */
const STEP_MS = 12_000;
/** 端末。alice2 はアリスの2つ目のタブ（同じ参加証）。 */
const SEATS = ["alice", "alice2", "bob"] as const;
type Seat = (typeof SEATS)[number];
type App = Net<Seat>;
/** 盤面のワード（歌手A の曲A1）。 */
const WORDS = ["a-summer", "a-tears", "a-bike"] as const;
const AMOUNTS: readonly Chip[] = [100, 500];

/** アリス（チーム1、司会者）とボブ（チーム2）が入り、曲A1 の賭けを受け付けているルーム。 */
async function open(): Promise<App> {
  const app = await openNet(
    [
      ["alice", "t1"],
      ["bob", "t2"],
    ],
    SEATS,
    (seat) => (seat === "bob" ? "bob" : "alice"),
  );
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
  if (alice.get(atoms.phase) !== "betting") throw new Error("組み立てで賭けの局面に進めなかった");
  return app;
}

type Act =
  | NetAct<Seat>
  | { op: "tap"; seat: Seat; wordId: string; amount: Chip }
  | { op: "undo"; seat: Seat }
  | { op: "undoChip"; seat: Seat; index: number }
  | { op: "toggleHost"; seat: Seat }
  | { op: "takeover"; seat: Seat }
  | { op: "admin"; seat: Seat; action: AdminAction }
  | { op: "advance" };

/** 司会者が押せる操作（賭けの局面のまわり）。ルームが断るものも混ぜる。 */
const ADMIN_ACTIONS: readonly AdminAction[] = [
  { kind: "abort" },
  { kind: "reveal" },
  { kind: "undo" },
  { kind: "nextSong", songId: "a2" },
  { kind: "showTitle", songId: "a2" },
  { kind: "betStart" },
];

type Snap = {
  quiet: boolean;
  server: { bets: string[]; coins: Record<string, number>; phase: string; version: number; hostId: string | null };
  terminals: Record<
    Seat,
    {
      memberId: string;
      connection: string;
      phase: string | undefined;
      version: number | undefined;
      hostMode: boolean;
      hostSwitch: boolean;
      awaiting: boolean;
      bets: string[];
      coins: Record<string, number>;
      pending: number;
      spendable: number;
      myCoins: number;
      personalStake: number;
      ownStake: number;
      rowStatuses: string[];
      foreignReturns: string[];
    }
  >;
};

/** チップを、置いた人とワードと額の文字にする（操作番号は端末が乱数で作るので比べない）。 */
const betKeys = (view: RoomView | null): string[] =>
  (view?.bets ?? []).map((bet) => `${bet.memberId}:${bet.wordId}:${bet.amount}`).toSorted();
const coinsOf = (view: RoomView | null): Record<string, number> =>
  Object.fromEntries((view?.teams ?? []).map((team) => [team.id, team.coins]));

const room = host<App, Act, null, Snap>({
  open,
  act: async (app, a) => {
    switch (a.op) {
      case "advance":
        app.now += STEP_MS;
        // 保存できなければ投げる。本番はランタイムがアラームをやり直す（ここでは次の advance がやり直す）
        await app.service.alarm().catch(ignore);
        return null;
      case "toggleHost":
      case "takeover":
      case "admin":
      case "tap":
      case "undo":
      case "undoChip":
        break;
      default:
        await netAct(app, a);
        return null;
    }
    const { store } = app.terminals[a.seat].link;
    switch (a.op) {
      case "toggleHost":
        // メニューのスイッチと同じく、いま見せている値の逆を送る
        store.set(atoms.setHostMode, !store.get(atoms.hostSwitch));
        break;
      case "takeover":
        store.set(atoms.takeOverHost);
        break;
      case "admin":
        store.set(atoms.admin, a.action);
        break;
      case "tap":
        store.set(atoms.selectedChip, a.amount);
        store.set(atoms.placeBet, a.wordId);
        break;
      case "undo":
        store.set(atoms.undoLast);
        break;
      case "undoChip": {
        // 明細の「戻す」と同じく、まだ戻していない自分のチップから選ぶ（古い順の何枚目か）
        const row = store.get(atoms.betRows).filter((each) => each.mine && each.status === "")[a.index];
        if (row) store.set(atoms.undoChip, row.opId);
        break;
      }
    }
    return null;
  },
  observe: (app) => {
    const server = savedView(app);
    const terminals = Object.fromEntries(
      SEATS.map((seat) => {
        const { store } = app.terminals[seat].link;
        const view = store.get(atoms.snapshot);
        return [
          seat,
          {
            memberId: app.terminals[seat].pass.memberId,
            connection: store.get(atoms.connection),
            phase: store.get(atoms.phase),
            version: store.get(atoms.version),
            hostMode: store.get(atoms.hostMode),
            hostSwitch: store.get(atoms.hostSwitch),
            awaiting: store.get(atoms.awaitingReply),
            bets: betKeys(view),
            coins: coinsOf(view),
            pending: store.get(atoms.pendingOps).length,
            spendable: store.get(atoms.spendable),
            myCoins: store.get(atoms.myTeam)?.coins ?? 0,
            personalStake: store.get(atoms.personalStake),
            ownStake: (view?.bets ?? [])
              .filter((bet) => bet.memberId === app.terminals[seat].pass.memberId)
              .reduce((sum, bet) => sum + bet.amount, 0),
            rowStatuses: store
              .get(atoms.betRows)
              .map((row) => row.status)
              .filter((status) => status !== ""),
            // 手元へ飛ばすチップのうち、ほかの人が置いたもの（自分の操作に対応するチップに限るはず）
            foreignReturns: store
              .get(atoms.returned)
              .flatMap((chip) =>
                "memberId" in chip && chip.memberId !== app.terminals[seat].pass.memberId ? [chip.opId] : [],
              ),
          },
        ];
      }),
    ) as Snap["terminals"];
    return {
      quiet: quiet(app),
      server: {
        bets: betKeys(server),
        coins: coinsOf(server),
        phase: server.phase,
        version: server.version,
        hostId: server.hostId,
      },
      terminals,
    };
  },
});

export const betSync = test<Act, { failing: boolean }, { room: typeof room }>({
  id: "bet-sync",
  maxSteps: 24,
  concurrency: 2,
  hosts: { room },
  state: () => ({ failing: false }),
  choices(w): Choice<Act>[] {
    const out: Choice<Act>[] = netChoices(w.apps.room, w.state.failing);
    for (const seat of SEATS) {
      const { store } = w.apps.room.terminals[seat].link;
      for (const wordId of WORDS) {
        for (const amount of AMOUNTS) out.push(choice<Act>({ op: "tap", seat, wordId, amount }));
      }
      out.push(choice<Act>({ op: "undo", seat }, 2), choice<Act>({ op: "toggleHost", seat }));
      for (const index of [0, 1, 2]) out.push(choice<Act>({ op: "undoChip", seat, index }, 2));
      // 代わるかを聞かれているときだけ、代わるボタンがある
      if (store.get(atoms.hostBusy)) out.push(choice<Act>({ op: "takeover", seat }, 2));
      for (const action of ADMIN_ACTIONS) out.push(choice<Act>({ op: "admin", seat, action }));
    }
    out.push(choice<Act>({ op: "advance" }, 2));
    return out;
  },
  act(w, a) {
    if (a.op === "failWrites") w.state.failing = a.on;
    w.hosts.room.send(a);
  },
  check(w) {
    const snap = w.snapshots.room;
    for (const seat of SEATS) {
      const t = snap.terminals[seat];
      assert(t.spendable >= 0, "spendable-not-negative", `${seat}: spendable ${t.spendable}`);
      expect(t.foreignReturns, `returns-only-own-chips:${seat}`).toEqual([]);
      // 網が空いて、この端末がつながっているときだけ、ルームと同じに見えるはず
      if (snap.quiet && t.connection === "live") {
        expect(t.bets, `bets-match-server:${seat}`).toEqual(snap.server.bets);
        expect(t.coins, `coins-match-server:${seat}`).toEqual(snap.server.coins);
        expect(t.pending, `nothing-pending:${seat}`).toEqual(0);
        expect(t.phase, `phase-match-server:${seat}`).toEqual(snap.server.phase);
        expect(t.version, `version-match-server:${seat}`).toEqual(snap.server.version);
        expect(t.hostMode, `host-match-server:${seat}`).toEqual(snap.server.hostId === t.memberId);
        expect(t.hostSwitch, `host-switch-settled:${seat}`).toEqual(t.hostMode);
        expect(t.awaiting, `no-reply-awaited:${seat}`).toEqual(false);
        // 明細の「自分」の合計は、ルームに残っている自分のチップの合計。送信中も返還中も残らない
        expect(t.personalStake, `personal-stake-matches-server:${seat}`).toEqual(t.ownStake);
        expect(t.rowStatuses, `rows-settled:${seat}`).toEqual([]);
      }
    }
  },
});
