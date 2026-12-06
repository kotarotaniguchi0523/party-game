import { createStore } from "jotai/vanilla";
import { beforeEach, describe, expect, it } from "vite-plus/test";
import * as atoms from "../src/client/atoms";
import { withoutAnswers, type Dataset } from "../src/shared/dataset";
import type { Bet, ClientMessage, DemoView, RoomView, ServerMessage } from "../src/shared/protocol";
import { DEFAULT_SETTINGS } from "../src/shared/rules";

const dataset: Dataset = {
  schemaVersion: 1,
  artist: { id: "a", name: "歌手A" },
  words: [
    { id: "w1", text: "夏", odds: 2 },
    { id: "w2", text: "涙", odds: 3.5 },
    { id: "w3", text: "自転車", odds: 14 },
  ],
  songs: [
    { id: "s1", title: "曲1", answers: ["w1"], board: ["w1", "w2"] },
    { id: "s2", title: "曲2", answers: ["w3"] },
  ],
};

const base: RoomView = {
  code: "1234",
  version: 3,
  phase: "betting",
  settings: DEFAULT_SETTINGS,
  teams: [
    { id: "t1", name: "チーム1", coins: 1000 },
    { id: "t2", name: "チーム2", coins: 1000 },
  ],
  members: [
    { id: "m1", nickname: "たろう", teamId: "t1" },
    { id: "m2", nickname: "はなこ", teamId: "t2" },
  ],
  artistId: "a",
  songId: "s1",
  played: 0,
  playedSongIds: [],
  deadline: Date.now() + 60_000,
  bets: [],
  answers: null,
  final: null,
  demo: null,
};

const bet = (opId: string, memberId: string, wordId: string, amount: number): Bet => ({
  opId,
  memberId,
  teamId: memberId === "m1" ? "t1" : "t2",
  wordId,
  amount,
});

/** 端末が送った賭けか取り消しの操作番号。 */
const opIdOf = (message?: ClientMessage) => (message as Extract<ClientMessage, { opId: string }>).opId;

function setup(view: RoomView = base) {
  const store = createStore();
  const sent: ClientMessage[] = [];
  store.set(atoms.myId, "m1");
  store.set(atoms.outbox, {
    post: (message) => {
      sent.push(message);
    },
  });
  const receive = (message: ServerMessage) => store.set(atoms.receive, message);
  // ルームからは答えを抜いたデータセットが局面より先に届く
  receive({ type: "room.data", datasets: [withoutAnswers(dataset)] });
  const snapshot = (next: RoomView) => receive({ type: "room.snapshot", serverNow: Date.now(), view: next });
  snapshot(view);
  return { store, sent, receive, snapshot };
}

describe("atoms", () => {
  let room: ReturnType<typeof setup>;

  beforeEach(() => {
    room = setup();
  });

  it("最初の局面でつながり、盤面は曲の board になる", () => {
    const { store } = room;
    expect(store.get(atoms.connection)).toBe("live");
    expect(store.get(atoms.board).map((word) => word.id)).toEqual(["w1", "w2"]);
    expect(store.get(atoms.screen)).toBe("board");
    expect(store.get(atoms.myTeam)?.id).toBe("t1");
    expect(store.get(atoms.data)).toEqual([withoutAnswers(dataset)]);
  });

  it("タップしたチップは返事を待たずに積まれ、残高から引かれる", () => {
    const { store, sent, receive } = room;
    store.set(atoms.selectedChip, 100);
    const placed = store.set(atoms.placeBet, "w1");
    const [message] = sent;
    expect(message).toMatchObject({ type: "bet.place", wordId: "w1", amount: 100 });
    // 置いたチップ（飛ばす演出に渡す）を返す
    expect(placed).toEqual({ opId: opIdOf(message), amount: 100 });
    expect(store.get(atoms.cardStack("w1"))).toMatchObject([{ teamId: "t1", amount: 100, pending: true }]);
    expect(store.get(atoms.spendable)).toBe(900);

    const opId = opIdOf(message);
    receive({
      type: "bet.applied",
      op: { kind: "place", bet: bet(opId, "m1", "w1", 100) },
      teamId: "t1",
      coins: 900,
      demo: false,
    });
    expect(store.get(atoms.pendingOps)).toEqual([]);
    expect(store.get(atoms.cardStack("w1"))).toMatchObject([{ opId, pending: false }]);
    expect(store.get(atoms.spendable)).toBe(900);
  });

  it("却下されたチップは手元へ戻り、理由が出る", () => {
    const { store, sent, receive } = room;
    store.set(atoms.placeBet, "w2");
    const opId = opIdOf(sent[0]);
    receive({ type: "bet.rejected", opId, reason: "closed" });
    expect(store.get(atoms.returned)).toEqual([{ kind: "place", opId, wordId: "w2", amount: 10 }]);
    expect(store.get(atoms.cardStack("w2"))).toEqual([]);
    expect(store.get(atoms.spendable)).toBe(1000);
    expect(store.get(atoms.notice)?.text).toBe("受付は終わりました");
  });

  it("同じ参加証のほかのタブで送った操作の却下は、この端末では知らせない", () => {
    const { store, receive } = setup({ ...base, phase: "locked", deadline: null });
    // 本人あての返事は、同じメンバーのすべての接続に届く
    receive({ type: "bet.rejected", opId: "other-tab", reason: "closed" });
    receive({ type: "admin.rejected", version: 4, reason: "stale" });
    expect(store.get(atoms.notice)).toBeNull();
    expect(store.get(atoms.rejection)).toBeNull();
    expect(store.get(atoms.returned)).toEqual([]);
    // この端末で待っている操作の却下は知らせる
    store.set(atoms.admin, { kind: "reveal" });
    receive({ type: "admin.rejected", version: 4, reason: "invalid" });
    expect(store.get(atoms.notice)?.text).toBe("いまはその操作ができません");
  });

  it("残高を超えるチップは送らない", () => {
    const { store, sent } = setup({ ...base, teams: [{ id: "t1", name: "チーム1", coins: 40 }] });
    store.set(atoms.selectedChip, 50);
    store.set(atoms.placeBet, "w1");
    expect(sent).toEqual([]);
    expect(store.get(atoms.notice)?.text).toBe("コインが足りません");
    store.set(atoms.selectedChip, 10);
    for (let i = 0; i < 5; i++) store.set(atoms.placeBet, "w1");
    expect(sent).toHaveLength(4);
  });

  it("ほかのチームのチップが届いても、変わっていないカードは同じ配列のまま", () => {
    const { store, receive } = room;
    const before = store.get(atoms.cardStack("w1"));
    receive({
      type: "bet.applied",
      op: { kind: "place", bet: bet("x1", "m2", "w2", 50) },
      teamId: "t2",
      coins: 950,
      demo: false,
    });
    expect(store.get(atoms.cardStack("w1"))).toBe(before);
    expect(store.get(atoms.cardStack("w2"))).toMatchObject([{ teamId: "t2", amount: 50 }]);
    expect(store.get(atoms.ranking).map(({ team, rank }) => [team.id, rank])).toEqual([
      ["t1", 1],
      ["t2", 2],
    ]);
  });

  it("賭けが届いても、曲の情報と盤面は同じものを返す（盤面と見出しは描き直さない）", () => {
    const { store, receive } = room;
    const table = store.get(atoms.table);
    const board = store.get(atoms.board);
    const phase = store.get(atoms.phase);
    receive({
      type: "bet.applied",
      op: { kind: "place", bet: bet("x1", "m2", "w2", 50) },
      teamId: "t2",
      coins: 950,
      demo: false,
    });
    expect(store.get(atoms.bets)).toHaveLength(1);
    expect(store.get(atoms.table)).toBe(table);
    expect(store.get(atoms.board)).toBe(board);
    expect(store.get(atoms.phase)).toBe(phase);
  });

  it("取り消しは自分の最後の1枚で、返事が来るまで取り消し中として見せる", () => {
    const { store, sent, receive } = setup({
      ...base,
      bets: [bet("a", "m1", "w1", 10), bet("b", "m2", "w1", 10), bet("c", "m1", "w2", 50)],
    });
    expect(store.get(atoms.lastChip)?.opId).toBe("c");
    // 外したチップ（手元へ飛ばす演出に渡す）を返す
    expect(store.set(atoms.undoLast)).toMatchObject({ opId: "c", wordId: "w2", teamId: "t1", amount: 50 });
    expect(sent[0]).toMatchObject({ type: "bet.undo", target: "c" });
    expect(store.get(atoms.cardStack("w2"))).toMatchObject([{ opId: "c", pending: true }]);
    expect(store.get(atoms.lastChip)?.opId).toBe("a");

    const opId = opIdOf(sent[0]);
    receive({ type: "bet.applied", op: { kind: "undo", opId, target: "c" }, teamId: "t1", coins: 990, demo: false });
    expect(store.get(atoms.cardStack("w2"))).toEqual([]);
    expect(store.get(atoms.myTeam)?.coins).toBe(990);
  });

  it("受付中でなければ置けず、取り消しもできない", () => {
    const { store, sent } = setup({ ...base, phase: "locked", deadline: null, bets: [bet("a", "m1", "w1", 10)] });
    store.set(atoms.placeBet, "w1");
    store.set(atoms.undoLast);
    expect(sent).toEqual([]);
    expect(store.get(atoms.lastChip)).toBeNull();
  });

  it("つなぎ直したら、局面に入っていない返事待ちを手元へ戻す", () => {
    const { store, sent, snapshot } = room;
    store.set(atoms.placeBet, "w1");
    store.set(atoms.placeBet, "w2");
    const kept = opIdOf(sent[0]);
    store.set(atoms.connection, "reconnecting");
    expect(store.get(atoms.canBet)).toBe(false);
    snapshot({
      ...base,
      bets: [bet(kept, "m1", "w1", 10)],
      teams: [{ id: "t1", name: "チーム1", coins: 990 }, base.teams[1]!],
    });
    expect(store.get(atoms.pendingOps)).toEqual([]);
    expect(store.get(atoms.cardStack("w1"))).toMatchObject([{ opId: kept, pending: false }]);
    expect(store.get(atoms.cardStack("w2"))).toEqual([]);
    // 届いていなかった1枚だけを、手元へ飛ばして戻す
    expect(store.get(atoms.returned)).toEqual([{ kind: "place", opId: opIdOf(sent[1]), wordId: "w2", amount: 10 }]);
    expect(store.get(atoms.spendable)).toBe(990);
  });

  it("つながっているあいだに届いた局面では、返事待ちを消さない", () => {
    const { store, snapshot } = room;
    store.set(atoms.placeBet, "w1");
    snapshot({ ...base, members: [...base.members, { id: "m3", nickname: "じろう", teamId: "t2" }] });
    expect(store.get(atoms.pendingOps)).toHaveLength(1);
    expect(store.get(atoms.returned)).toEqual([]);
  });

  it("手元へ戻すチップは1回だけの知らせで、空にしたら出し直さず、局面が変わったら捨てる", () => {
    const { store, sent, receive, snapshot } = room;
    store.set(atoms.placeBet, "w1");
    store.set(atoms.placeBet, "w2");
    // 続けて却下されたら、どちらも戻す（前の知らせを上書きしない）
    receive({ type: "bet.rejected", opId: opIdOf(sent[0]), reason: "closed" });
    receive({ type: "bet.rejected", opId: opIdOf(sent[1]), reason: "closed" });
    expect(store.get(atoms.returned).map((chip) => chip.wordId)).toEqual(["w1", "w2"]);
    // トレイが飛ばして空にしたら、同じ局面がまた届いても出し直さない
    store.set(atoms.returned, []);
    snapshot({ ...base, version: 4 });
    expect(store.get(atoms.returned)).toEqual([]);
    // 飛ばす前に局面が変わったら、もうカードの上にないので捨てる
    store.set(atoms.placeBet, "w1");
    receive({ type: "bet.rejected", opId: opIdOf(sent[2]), reason: "closed" });
    snapshot({ ...base, phase: "locked", deadline: null });
    expect(store.get(atoms.returned)).toEqual([]);
  });

  it("つなぎ直したときに曲が進んでいたら、返事待ちのチップは戻さない（届いて精算まで済んだかもしれない）", () => {
    const { store, snapshot } = room;
    store.set(atoms.placeBet, "w1");
    store.set(atoms.connection, "reconnecting");
    snapshot({ ...base, phase: "revealed", played: 1, deadline: null, answers: ["w1"] });
    expect(store.get(atoms.pendingOps)).toEqual([]);
    expect(store.get(atoms.returned)).toEqual([]);

    // 同じ曲で締め切ったあとなら、届いていないチップを戻す
    const other = setup();
    other.store.set(atoms.placeBet, "w2");
    other.store.set(atoms.connection, "reconnecting");
    other.snapshot({ ...base, phase: "locked", deadline: null });
    expect(other.store.get(atoms.returned)).toMatchObject([{ wordId: "w2" }]);
    // 次の曲に進んでいたら戻さない
    const next = setup();
    next.store.set(atoms.placeBet, "w2");
    next.store.set(atoms.connection, "reconnecting");
    next.snapshot({ ...base, songId: "s2", played: 1 });
    expect(next.store.get(atoms.returned)).toEqual([]);
  });

  it("デモ中は練習用の台帳と残高を使い、本番の残高は変わらない", () => {
    const { store, sent, receive, snapshot } = setup({
      ...base,
      phase: "waiting",
      songId: null,
      deadline: null,
      demo: { phase: "practicing", coins: { t1: 1000, t2: 1000 }, bets: [] },
    });
    expect(store.get(atoms.screen)).toBe("board");
    expect(store.get(atoms.stage)).toBe("practicing");
    expect(store.get(atoms.table)).toMatchObject({ demo: true, open: true });
    expect(store.get(atoms.board).map((word) => word.id)).toContain("d1");
    store.set(atoms.selectedChip, 500);
    store.set(atoms.placeBet, "d1");
    const opId = opIdOf(sent[0]);
    receive({
      type: "bet.applied",
      op: { kind: "place", bet: bet(opId, "m1", "d1", 500) },
      teamId: "t1",
      coins: 500,
      demo: true,
    });
    expect(store.get(atoms.myTeam)?.coins).toBe(500);
    expect(store.get(atoms.snapshot)?.teams[0]?.coins).toBe(1000);
    expect(store.get(atoms.cardStack("d1"))).toHaveLength(1);
    expect(store.get(atoms.result)).toBeNull();

    // デモの開示の結果も、練習の盤面と賭けから端末で出す（きみ 500 × 1.5 = 750）
    const demo: DemoView = {
      phase: "practiceRevealed",
      coins: { t1: 1250, t2: 1000 },
      bets: [bet(opId, "m1", "d1", 500)],
    };
    snapshot({ ...base, phase: "waiting", songId: null, deadline: null, demo });
    expect(store.get(atoms.result)).toEqual({ answers: ["d1", "d3", "d6"], payouts: { t1: 750 }, deltas: { t1: 250 } });
    expect(store.get(atoms.table)).toMatchObject({ demo: true, open: false });
    expect(store.get(atoms.screen)).toBe("board");
  });

  it("大事な操作は確認を挟み、送るときは版番号を付け、返事が来るまで次を送らない", () => {
    const { store, sent, receive, snapshot } = setup({ ...base, phase: "locked", deadline: null });
    store.set(atoms.requestAdmin, { kind: "reveal" });
    expect(sent).toEqual([]);
    expect(store.get(atoms.confirm)).toEqual({ kind: "reveal" });
    store.set(atoms.admin, { kind: "reveal" });
    expect(sent).toEqual([{ type: "admin", expectedVersion: 3, action: { kind: "reveal" } }]);
    expect(store.get(atoms.confirm)).toBeNull();
    expect(store.get(atoms.adminRequest)).toEqual({ status: "sending", action: { kind: "reveal" } });

    store.set(atoms.requestAdmin, { kind: "abort" });
    expect(sent).toHaveLength(1); // 返事待ちのあいだは送らない
    receive({ type: "admin.rejected", version: 4, reason: "stale" });
    expect(store.get(atoms.notice)?.text).toBe("ほかの人が先に進めました");
    store.set(atoms.requestAdmin, { kind: "abort" });
    expect(sent).toHaveLength(2);
    // ほかの人の参加などで局面が届いても、それは返事ではない
    snapshot({ ...base, phase: "titleShown", version: 4, deadline: null });
    expect(store.get(atoms.adminBusy)).toBe(true);
    receive({ type: "admin.accepted" });
    expect(store.get(atoms.adminBusy)).toBe(false);

    // つなぎ直したら返事は届かないので、つないだ直後の局面で待つのをやめる
    store.set(atoms.admin, { kind: "undo" });
    expect(sent).toHaveLength(3);
    store.set(atoms.connection, "reconnecting");
    snapshot({ ...base, phase: "titleShown", version: 4, deadline: null });
    expect(store.get(atoms.adminBusy)).toBe(false);
    // つながっていないあいだは送らない
    store.set(atoms.connection, "reconnecting");
    store.set(atoms.admin, { kind: "betStart" });
    expect(sent).toHaveLength(3);
  });

  it("局面が進んだら、開いていた確認ダイアログを閉じる", () => {
    const { store, snapshot } = setup({ ...base, phase: "locked", deadline: null });
    store.set(atoms.requestAdmin, { kind: "reveal" });
    snapshot({ ...base, phase: "revealed", version: 4, deadline: null });
    expect(store.get(atoms.confirm)).toBeNull();
    expect(store.get(atoms.screen)).toBe("roundResult");
    // やめたら何も送らずに閉じる
    store.set(atoms.requestAdmin, { kind: "end" });
    store.set(atoms.cancelAdmin);
    expect(store.get(atoms.adminRequest)).toEqual({ status: "idle" });
  });

  it("締切時刻を過ぎたら、サーバーの締め切りが届く前でも置けない", () => {
    const { store, sent } = setup({ ...base, deadline: Date.now() - 1, bets: [bet("a", "m1", "w1", 10)] });
    expect(store.set(atoms.placeBet, "w1")).toBeNull();
    // 外せなかったことを返す（トレイはチップを飛ばさない）
    expect(store.get(atoms.lastChip)?.opId).toBe("a");
    expect(store.set(atoms.undoLast)).toBeNull();
    expect(sent).toEqual([]);
  });

  it("却下されたカードを知らせ、このラウンドで自チームが賭けた額を数える", () => {
    const { store, sent, receive } = setup({ ...base, bets: [bet("a", "m1", "w1", 10), bet("b", "m2", "w1", 50)] });
    store.set(atoms.selectedChip, 100);
    expect(store.set(atoms.placeBet, "w2")).not.toBeNull();
    expect(store.get(atoms.myStake)).toBe(110);
    const opId = opIdOf(sent[0]);
    receive({ type: "bet.rejected", opId, reason: "insufficient" });
    expect(store.get(atoms.rejection)?.wordId).toBe("w2");
    expect(store.get(atoms.myStake)).toBe(10);
  });

  it("開示した曲で増えたコインから演出の段階を決め、いちばん高いオッズの的中は大穴", () => {
    // 結果は端末が賭けと、開示の局面に載った正解ワードから出す
    const revealed = (bets: Bet[], answers: string[]) =>
      setup({ ...base, phase: "revealed", played: 1, songId: "s2", deadline: null, bets, answers });
    expect(revealed([bet("a", "m1", "w1", 100)], ["w3"]).store.get(atoms.myWin)).toEqual({
      coins: 0,
      paid: 0,
      tier: "none",
    });
    // 残高に足されるのは、賭けた分を含めた額
    expect(revealed([bet("a", "m1", "w1", 100)], ["w1"]).store.get(atoms.myWin)).toEqual({
      coins: 100,
      paid: 200,
      tier: "small",
    });
    expect(revealed([bet("a", "m1", "w2", 200)], ["w2"]).store.get(atoms.myWin)?.tier).toBe("medium");
    expect(revealed([bet("a", "m1", "w2", 500)], ["w2"]).store.get(atoms.myWin)?.tier).toBe("large");
    expect(revealed([bet("a", "m1", "w3", 10)], ["w3"]).store.get(atoms.myWin)).toEqual({
      coins: 130,
      paid: 140,
      tier: "jackpot",
    });
    expect(revealed([bet("a", "m2", "w3", 10)], ["w3"]).store.get(atoms.myWin)?.tier).toBe("none");
  });

  it("ロビーでの名前とチームの変更を送り、チームの並びはチームが増えたときだけ変わる", () => {
    const { store, sent, snapshot } = setup({ ...base, phase: "lobby", deadline: null });
    store.set(atoms.updateMember, { teamId: "t2" });
    expect(sent).toEqual([{ type: "member.update", teamId: "t2" }]);
    const ids = store.get(atoms.teamIds);
    snapshot({ ...base, phase: "lobby", deadline: null, members: [] });
    expect(store.get(atoms.teamIds)).toBe(ids);
    snapshot({
      ...base,
      phase: "lobby",
      deadline: null,
      teams: [...base.teams, { id: "t3", name: "チーム3", coins: 0 }],
    });
    expect(store.get(atoms.teamIds)).toEqual(["t1", "t2", "t3"]);
  });

  it("ラウンドの番号は開示した曲数といまの曲から出し、設定の曲数で止める", () => {
    const round = (view: Partial<RoomView>) => setup({ ...base, ...view }).store.get(atoms.round);
    expect(round({ phase: "betting", played: 0 })).toBe(1);
    expect(round({ phase: "revealed", played: 1, deadline: null })).toBe(1);
    expect(round({ phase: "waiting", played: 1, deadline: null })).toBe(2);
    expect(round({ phase: "waiting", played: 10, deadline: null })).toBe(10);
    expect(round({ phase: "finished", played: 3, deadline: null })).toBe(3);
  });

  it("順位表のチームには、全チームの並び順でチームの色の番号を付ける", () => {
    // チーム3 はメンバーがいないので載らないが、チーム4 の色は4番目のまま
    const teams = [
      base.teams[0]!,
      { id: "t2", name: "チーム2", coins: 0 },
      { id: "t3", name: "チーム3", coins: 500 },
      { id: "t4", name: "チーム4", coins: 2000 },
    ];
    const members = [...base.members, { id: "m3", nickname: "じろう", teamId: "t4" }];
    const { store } = setup({ ...base, teams, members });
    expect(store.get(atoms.ranking).map(({ team, rank, color }) => [team.id, rank, color])).toEqual([
      ["t4", 1, 3],
      ["t1", 2, 0],
      ["t2", 3, 1],
    ]);
  });

  it("開示の結果は局面に載った正解ワードから出し、開示の前は出さない", () => {
    const { store, snapshot } = setup({ ...base, phase: "locked", deadline: null, bets: [bet("a", "m1", "w1", 100)] });
    expect(store.get(atoms.result)).toBeNull();
    snapshot({ ...base, phase: "revealed", deadline: null, bets: [bet("a", "m1", "w1", 100)], answers: ["w1"] });
    expect(store.get(atoms.result)).toEqual({ answers: ["w1"], payouts: { t1: 200 }, deltas: { t1: 100 } });
    expect(store.get(atoms.screen)).toBe("roundResult");
  });

  it("開示の演出は、その曲の開示を受けたときに始め、結果の画面のあいだにつなぎ直しても止めない", () => {
    const { store, receive } = setup({ ...base, phase: "locked", deadline: null });
    const snap = (view: Partial<RoomView>) =>
      receive({ type: "room.snapshot", serverNow: Date.now(), view: { ...base, deadline: null, ...view } });
    expect(store.get(atoms.fanfare)).toBe(false);
    snap({ phase: "revealed", played: 1, answers: ["w1"] });
    expect(store.get(atoms.fanfare)).toBe(true);
    snap({ phase: "revealed", played: 1, answers: ["w1"] });
    expect(store.get(atoms.fanfare)).toBe(true);
    // 開示から入ったデモから戻っても繰り返さない
    const demo: DemoView = { phase: "practicing", coins: { t1: 1000 }, bets: [] };
    snap({ phase: "revealed", played: 1, answers: ["w1"], demo });
    expect(store.get(atoms.fanfare)).toBe(false);
    snap({ phase: "revealed", played: 1, answers: ["w1"] });
    expect(store.get(atoms.fanfare)).toBe(false);
    snap({ phase: "titleShown", played: 1 });
    expect(store.get(atoms.fanfare)).toBe(false);
  });

  it("最終結果の演出は、最終結果に進んだのを受けたときだけ出し、閉じても出し直さない", () => {
    const snap = (store: ReturnType<typeof setup>["store"], phase: RoomView["phase"]) =>
      store.set(atoms.receive, {
        type: "room.snapshot",
        serverNow: Date.now(),
        view: { ...base, deadline: null, phase },
      });
    // 読み込み直しで最終結果から入ったときは出さない
    expect(setup({ ...base, phase: "finished", deadline: null }).store.get(atoms.finale)).toBe(false);
    const { store } = setup({ ...base, phase: "revealed", deadline: null });
    snap(store, "finished");
    expect(store.get(atoms.finale)).toBe(true);
    snap(store, "closed");
    expect(store.get(atoms.finale)).toBe(true);
    // 取り消しで結果に戻ったら下ろす
    const again = setup({ ...base, phase: "revealed", deadline: null }).store;
    snap(again, "finished");
    snap(again, "revealed");
    expect(again.get(atoms.finale)).toBe(false);
  });
});
