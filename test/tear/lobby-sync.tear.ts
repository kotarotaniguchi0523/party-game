/**
 * ロビーの、端末とルームのあいだのモデル（tear）。組み立ては room-net.ts。
 * メンバーがチームを替え、司会者がチームを足したり減らしたりするあいだに、網が切れたり、ルームが休止から起きたり、
 * 保存が失敗したりする。網が空いて、どの端末もつながっているときに、端末の見ているメンバーとチームが、ルームの保存と
 * 同じかを確かめる。自分のチームが、見えているチームのどれかか、チームなしであることは、いつでも確かめる。
 *
 * 流し方: pnpm test:tear（bun が要る）
 */
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type { Choice } from "@anomaly/tear/mbt";
import * as atoms from "../../src/client/atoms";
import type { AdminAction, RoomView } from "../../src/shared/protocol";
import { drain, netAct, netChoices, openNet, quiet, savedView } from "./room-net";
import type { Net, NetAct } from "./room-net";

/** 端末。alice2 はアリスの2つ目のタブ（同じ参加証）。キャロルはチームなしで入る。 */
const SEATS = ["alice", "alice2", "bob", "carol"] as const;
type Seat = (typeof SEATS)[number];
type App = Net<Seat>;
/** 選べるチーム（初めは t1 と t2。t3 から t5 は司会者が足すとできる）と、チームなし。 */
const TEAMS = ["t1", "t2", "t3", "t4", "t5", null] as const;
const ADMIN_ACTIONS: readonly AdminAction[] = [{ kind: "addTeam" }, { kind: "removeTeam" }];

/** アリス（チーム1、司会者）、ボブ（チーム2）、キャロル（チームなし）が入ったロビー。 */
async function open(): Promise<App> {
  const app = await openNet(
    [
      ["alice", "t1"],
      ["bob", "t2"],
      ["carol", null],
    ],
    SEATS,
    (seat) => (seat === "alice2" ? "alice" : seat),
  );
  app.terminals.alice.link.store.set(atoms.setHostMode, true);
  drain(app);
  if (savedView(app).hostId !== app.terminals.alice.pass.memberId) throw new Error("組み立てで司会者になれなかった");
  return app;
}

type Act =
  | NetAct<Seat>
  | { op: "team"; seat: Seat; teamId: string | null }
  | { op: "admin"; seat: Seat; action: AdminAction }
  | { op: "toggleHost"; seat: Seat };

type Snap = {
  quiet: boolean;
  server: { members: string[]; teams: string[]; hostId: string | null; version: number };
  terminals: Record<
    Seat,
    {
      memberId: string;
      connection: string;
      members: string[];
      teams: string[];
      myTeamId: string | null | undefined;
      hostMode: boolean;
      version: number | undefined;
      awaiting: boolean;
    }
  >;
};

/** メンバーを「ID:チーム」の文字にする。 */
const memberKeys = (members: RoomView["members"] | undefined): string[] =>
  (members ?? []).map((member) => `${member.id}:${member.teamId ?? "-"}`).toSorted();

const room = host<App, Act, null, Snap>({
  open,
  act: async (app, a) => {
    switch (a.op) {
      case "team":
      case "admin":
      case "toggleHost":
        break;
      default:
        await netAct(app, a);
        return null;
    }
    const { store } = app.terminals[a.seat].link;
    switch (a.op) {
      case "team":
        store.set(atoms.updateMember, { teamId: a.teamId });
        break;
      case "admin":
        store.set(atoms.admin, a.action);
        break;
      case "toggleHost":
        store.set(atoms.setHostMode, !store.get(atoms.hostSwitch));
        break;
    }
    return null;
  },
  observe: (app) => {
    const server = savedView(app);
    const terminals = Object.fromEntries(
      SEATS.map((seat) => {
        const { store } = app.terminals[seat].link;
        return [
          seat,
          {
            memberId: app.terminals[seat].pass.memberId,
            connection: store.get(atoms.connection),
            members: memberKeys(store.get(atoms.members)),
            teams: store.get(atoms.teamIds),
            myTeamId: store.get(atoms.me)?.teamId,
            hostMode: store.get(atoms.hostMode),
            version: store.get(atoms.version),
            awaiting: store.get(atoms.awaitingReply),
          },
        ];
      }),
    ) as Snap["terminals"];
    return {
      quiet: quiet(app),
      server: {
        members: memberKeys(server.members),
        teams: server.teams.map((team) => team.id),
        hostId: server.hostId,
        version: server.version,
      },
      terminals,
    };
  },
});

export const lobbySync = test<Act, { failing: boolean }, { room: typeof room }>({
  id: "lobby-sync",
  maxSteps: 24,
  concurrency: 2,
  hosts: { room },
  state: () => ({ failing: false }),
  choices(w): Choice<Act>[] {
    const out: Choice<Act>[] = netChoices(w.apps.room, w.state.failing);
    for (const seat of SEATS) {
      const { store } = w.apps.room.terminals[seat].link;
      // 画面と同じく、つながっているあいだに、いま見えているのと違うチームだけを選べる（ラジオは同じ値では知らせない）
      const shown = store.get(atoms.me)?.teamId;
      if (store.get(atoms.live)) {
        for (const teamId of TEAMS) if (teamId !== shown) out.push(choice<Act>({ op: "team", seat, teamId }));
      }
      for (const action of ADMIN_ACTIONS) out.push(choice<Act>({ op: "admin", seat, action }, 2));
      out.push(choice<Act>({ op: "toggleHost", seat }));
    }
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
      if (t.myTeamId) {
        assert(t.teams.includes(t.myTeamId), "my-team-shown", `${seat}: ${t.myTeamId} not in ${t.teams.join(",")}`);
      }
      // 網が空いて、この端末がつながっているときだけ、ルームと同じに見えるはず
      if (snap.quiet && t.connection === "live") {
        expect(t.members, `members-match-server:${seat}`).toEqual(snap.server.members);
        expect(t.teams, `teams-match-server:${seat}`).toEqual(snap.server.teams);
        expect(t.version, `version-match-server:${seat}`).toEqual(snap.server.version);
        expect(t.hostMode, `host-match-server:${seat}`).toEqual(snap.server.hostId === t.memberId);
        expect(t.awaiting, `no-reply-awaited:${seat}`).toEqual(false);
      }
    }
  },
});
