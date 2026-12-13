/**
 * 偽のルームのサーバー（端末とルームのあいだの WebSocket だけを差し替える境界の偽物）。
 * 決まった局面を流し、時刻や乱数に左右されない画面を出す。見た目の回帰テスト（e2e/vrt）と演出（e2e/effects）が使う。
 * 賭けは盤面ごとに、10 / 100 / 500 / 1000 / 5000 の山と、全チームが賭けたカードを置く。
 */
import type { Page } from "@playwright/test";
import type { Dataset } from "../src/shared/dataset";
import { settleRound } from "../src/shared/payout";
import { serverTime } from "../src/shared/protocol";
import type { Bet, Member, Pass, RoomView, ServerMessage, Team } from "../src/shared/protocol";

export const CODE = "1234";
const PASS: Pass = { code: CODE, memberId: "m1", token: "token" };

/** src/data は Workers KV の中身で置き換わるので、ここに固定のデータセットを持つ。オッズは熱さの5段階をすべて含む。 */
const DATASET: Dataset = {
  schemaVersion: 1,
  artist: { id: "vrt", name: "テスト歌手" },
  words: [
    ["きみ", 1.3],
    ["夢", 1.8],
    ["空", 2],
    ["夜", 2.2],
    ["涙", 2.5],
    ["風", 3],
    ["星", 3.5],
    ["夏", 4],
    ["手", 4.5],
    ["約束", 6],
    ["海", 7],
    ["雨", 8],
    ["電車", 12],
    ["自転車", 14],
    ["コーヒー", 20],
    ["冷蔵庫", 40],
  ].map(([text, odds], i) => ({ id: `w${String(i + 1).padStart(2, "0")}`, text: String(text), odds: Number(odds) })),
  songs: [
    { id: "s1", title: "七月のラムネ", answers: ["w02", "w05", "w10", "w16"] },
    { id: "s2", title: "まだ見ぬ朝", answers: [] },
  ],
};

/** 終盤の局面にして、大きく賭けられる残高にしておく。 */
const START_COINS = 12_000;

const teamsOf = (count: number): Team[] =>
  Array.from({ length: count }, (_, i) => ({ id: `t${i + 1}`, name: `チーム${i + 1}`, coins: START_COINS }));
const NAMES = ["たろう", "はなこ", "じろう", "さくら", "けんた", "みどり", "ゆうき", "あおい"];
const membersOf = (teams: Team[]): Member[] =>
  teams.map((team, i) => ({ id: `m${i + 1}`, nickname: NAMES[i]!, teamId: team.id }));

/** 賭けの置き方。カードごとに [チーム番号, 額, 枚数]。 */
type Pile = [team: number, amount: number, count: number][];
function betsOf(teamCount: number): Bet[] {
  const all: Pile = Array.from({ length: teamCount }, (_, i) => [i + 1, [10, 50, 100, 500][i % 4]!, 1 + (i % 3)]);
  const piles: Record<string, Pile> = {
    w01: [[1, 10, 1]],
    w02: [[2, 100, 1]],
    w03: [[3, 500, 1]],
    w04: [[1, 500, 2]],
    w06: [[2, 500, 10]],
    w07: [[3, 100, 10]],
    w10: all,
    w16: [
      [1, 50, 2],
      [2, 100, 1],
    ],
  };
  if (teamCount > 3) piles.w12 = Array.from({ length: teamCount }, (_, i) => [i + 1, 500, 4]);
  let serial = 0;
  return Object.entries(piles).flatMap(([wordId, pile]) =>
    pile.flatMap(([team, amount, count]) =>
      Array.from({ length: count }, () => {
        serial += 1;
        return {
          opId: `op${serial}`,
          memberId: `m${team}`,
          teamId: `t${team}`,
          wordId,
          amount,
        };
      }),
    ),
  );
}

const stakeOf = (bets: Bet[], teamId: string) =>
  bets.filter((bet) => bet.teamId === teamId).reduce((sum, bet) => sum + bet.amount, 0);

/** チームの数と画面（ロビー、賭けの最中、締め切ったあと、結果、最終結果）を決めた局面。 */
export function viewOf(teamCount: number, phase: "lobby" | "betting" | "locked" | "revealed" | "finished"): RoomView {
  const teams = teamsOf(teamCount);
  const base: RoomView = {
    code: CODE,
    version: 10,
    phase,
    settings: { initialCoins: 1500, songCount: 10, betSeconds: 30 },
    teams,
    members: membersOf(teams),
    hostId: null,
    sync: null,
    artistId: null,
    songId: null,
    played: 0,
    playedSongIds: [],
    playedSongs: [],
    deadline: null,
    bets: [],
    answers: null,
    final: null,
    demo: null,
  };
  if (phase === "lobby") return base;
  const bets = betsOf(teamCount);
  const song = DATASET.songs[0]!;
  const settled = settleRound(bets, DATASET, song);
  const after = teams.map((team) => ({
    ...team,
    coins: team.coins - stakeOf(bets, team.id) + (settled.payouts[team.id] ?? 0),
  }));
  const round = { artistId: DATASET.artist.id, songId: song.id, played: 4, playedSongIds: ["x1", "x2", "x3", "x4"] };
  if (phase === "betting") {
    const left = teams.map((team) => ({ ...team, coins: team.coins - stakeOf(bets, team.id) }));
    // 締切は撮り終えるまで来ない先にする（残り時間の表示は撮るときに隠す）
    return { ...base, ...round, teams: left, bets, deadline: serverTime(Date.now() + 10 * 60_000) };
  }
  if (phase === "locked") {
    const left = teams.map((team) => ({ ...team, coins: team.coins - stakeOf(bets, team.id) }));
    return { ...base, ...round, version: 9, teams: left, bets };
  }
  if (phase === "revealed") return { ...base, ...round, played: 5, teams: after, bets, answers: song.answers };
  return {
    ...base,
    played: 10,
    teams: after,
    final: {
      bestHits: [{ teamId: "t1", artistId: DATASET.artist.id, wordId: "w16", odds: 40 }],
      bestRound: { teamId: "t2", delta: 4200, round: 5 },
    },
  };
}

/** つないだあとに局面をもう1つ送る（ほかの人の操作で局面が進んだように）。 */
export type FakeRoom = { push: (next: RoomView) => Promise<void> };

/**
 * 部屋番号 {@link CODE} の参加証を置き、ルームの WebSocket を偽のサーバーにつなぐ。つながったら `view` の局面を1つ送る。
 * 開くのは呼ぶ側（`RoomPage.open`）。返す `push` で、あとから局面をもう1つ送れる。
 */
export async function serveRoom(page: Page, view: RoomView): Promise<FakeRoom> {
  const connected = Promise.withResolvers<(message: ServerMessage) => void>();
  let current = view;
  await page.addInitScript(
    ([key, pass]) => localStorage.setItem(key!, pass!),
    [`party-game:pass:${CODE}`, JSON.stringify(PASS)],
  );
  await page.routeWebSocket(/\/parties\/room\//u, (socket) => {
    const send = (message: ServerMessage) => socket.send(JSON.stringify(message));
    socket.onMessage((message) => {
      if (message === "ping") {
        socket.send("pong");
        return;
      }
      // 司会者モードのオンとオフだけは受け、いまの局面の司会者を変えて送り直す
      const sent = JSON.parse(String(message)) as { type?: string };
      if (sent.type === "host.claim" || sent.type === "host.release") {
        current = { ...current, hostId: sent.type === "host.claim" ? PASS.memberId : null };
        send({ type: "room.snapshot", serverNow: serverTime(Date.now()), view: current });
      }
    });
    send({ type: "room.data", datasets: [DATASET] });
    // つなぎ直したときも、司会者や送り直した局面を保つ
    send({ type: "room.snapshot", serverNow: serverTime(Date.now()), view: current });
    connected.resolve(send);
  });
  return {
    push: async (next: RoomView) => {
      current = next;
      (await connected.promise)({ type: "room.snapshot", serverNow: serverTime(Date.now()), view: next });
    },
  };
}
