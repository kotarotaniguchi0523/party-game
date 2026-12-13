import { CONFIRM_QUESTION, NO_UNDO } from "../src/client/messages";
/**
 * 端末の状態（atoms）。本物の RoomCore で局面を作り、偽の WebSocket（FakeNetwork）で本物の store につなぐ。
 * 確かめるのは画面が読むもの（盤面、カードのチップ、残高、知らせ、確認ダイアログ、演出の印）と、ルームへ送ったメッセージだけ。
 */
import { createStore } from "jotai/vanilla";
import { describe, expect, it } from "vite-plus/test";
import * as atoms from "../src/client/atoms";
import { adminFlow, hostFlow, trackPending } from "../src/client/flows";
import { withoutAnswers } from "../src/shared/dataset";
import type { AdminAction } from "../src/shared/protocol";
import { DEFAULT_SETTINGS } from "../src/shared/rules";
import {
  artistA,
  artistB,
  artistTie,
  asIs,
  bettingRoom,
  createRoom,
  datasets,
  FakeNetwork,
  joinAs,
  lobbyRoom,
  lockedRoom,
  place,
  playSong,
  revealedRoom,
  sampleDatasets,
  startedRoom,
  Terminal,
  undoChip,
} from "./fixtures";
import type { SeatBet } from "./fixtures";
import { FakeTicker } from "./fakes";

/** BETスタートした曲A1 のルームに、アリス（t1）の端末をつなぐ。 */
function bettingTerminal(settings = DEFAULT_SETTINGS) {
  const room = bettingRoom(settings);
  const network = new FakeNetwork(room);
  return { room, network, alice: network.connect(room.alice) };
}

/** 締め切った曲A1 のルームに、アリスの端末をつなぐ。 */
function lockedTerminal(bets: readonly SeatBet[] = [], settings = DEFAULT_SETTINGS) {
  const room = lockedRoom(bets, settings);
  const network = new FakeNetwork(room);
  return { room, network, alice: network.connect(room.alice) };
}

/** 端末が送った賭けか取り消しの操作番号。 */
const opIdOf = (terminal: Terminal, index: number) => {
  const message = terminal.sent[index];
  if (message?.type !== "bet.place" && message?.type !== "bet.undo") throw new Error("賭けか取り消しを送っていない");
  return message.opId;
};

describe("つないだとき", () => {
  it("最初の局面でつながり、盤面は曲の board、データセットは答えを抜いたもの", () => {
    // Arrange
    const room = bettingRoom();
    const network = new FakeNetwork(room);

    // Act
    const { store } = network.connect(room.alice);

    // Assert
    expect(store.get(atoms.connection)).toBe("live");
    expect(store.get(atoms.board).map((word) => word.id)).toEqual(["a-summer", "a-tears", "a-bike"]);
    expect(store.get(atoms.screen)).toBe("board");
    expect(store.get(atoms.myTeam)?.id).toBe("t1");
    expect(store.get(atoms.table)).toMatchObject({ demo: false, open: true });
    // アリスはルームの司会者
    expect(store.get(atoms.hostMode)).toBe(true);
    expect(store.get(atoms.data)).toEqual(datasets.map((each) => withoutAnswers(each)));
  });

  it("2人目のメンバーの端末では、2人目とそのチームが自分と自チーム", () => {
    // Arrange
    const room = bettingRoom();
    const network = new FakeNetwork(room);

    // Act
    const { store } = network.connect(room.bob);

    // Assert
    expect(store.get(atoms.me)?.id).toBe(room.bob);
    expect(store.get(atoms.myTeam)?.id).toBe("t2");
  });

  it("自チームの ID は、自分のメンバーのチーム。メンバーにいない端末では undefined", () => {
    // Arrange
    const room = bettingRoom();
    const network = new FakeNetwork(room);

    // Act
    const bob = network.connect(room.bob);
    const stranger = network.connect("nobody");

    // Assert
    expect(bob.store.get(atoms.myTeamId)).toBe("t2");
    expect(stranger.store.get(atoms.myTeamId)).toBeUndefined();
  });

  it("メンバーにいない端末は、受付中でもチップを置けず、外すこともできない", () => {
    // Arrange: 本物のサーバー（room.server.ts）は参加証の合わない接続を断るので、この局面は本物では作れない。
    // 端末も自分がメンバーにいなければ賭けを送らない守りを持つので、参加証を確かめない FakeNetwork につないで確かめる
    const room = bettingRoom();
    const network = new FakeNetwork(room);
    const stranger = network.connect("nobody");

    // Act
    const placed = stranger.store.set(atoms.placeBet, "a-summer");

    // Assert
    expect(stranger.store.get(atoms.canBet)).toBe(false);
    expect(stranger.store.get(atoms.canUndo)).toBe(false);
    expect(placed).toBeNull();
    expect(stranger.sent).toEqual([]);
  });

  it("つなぐ前（局面が届く前）は、チームの並びは空で、画面はまだない", () => {
    // Arrange
    const room = bettingRoom();

    // Act
    const { store } = new Terminal(new FakeNetwork(room), room.alice);

    // Assert
    expect(store.get(atoms.teamIds)).toEqual([]);
    expect(store.get(atoms.screen)).toBeNull();
  });
});

describe("チップを置く", () => {
  it("タップしたチップは返事を待たずに積まれ、残高から引かれ、置いたチップを返す", () => {
    // Arrange
    const { alice } = bettingTerminal();
    alice.store.set(atoms.selectedChip, 100);

    // Act
    const placed = alice.store.set(atoms.placeBet, "a-summer");

    // Assert
    expect(placed).toEqual({ opId: opIdOf(alice, 0), amount: 100 });
    expect(alice.sent).toEqual([{ type: "bet.place", opId: placed!.opId, wordId: "a-summer", amount: 100 }]);
    expect(alice.store.get(atoms.cardStack("a-summer"))).toMatchObject([{ teamId: "t1", amount: 100, pending: true }]);
    expect(alice.store.get(atoms.spendable)).toBe(900);
  });

  it("受け付けた返事が届いたら、確定したチップとして見せる", () => {
    // Arrange
    const { room, alice } = bettingTerminal();
    alice.store.set(atoms.selectedChip, 100);
    const placed = alice.store.set(atoms.placeBet, "a-summer")!;

    // Act
    alice.flush();

    // Assert
    expect(alice.store.get(atoms.cardStack("a-summer"))).toMatchObject([{ opId: placed.opId, pending: false }]);
    expect(alice.store.get(atoms.spendable)).toBe(900);
    expect(room.core.view().bets).toMatchObject([{ opId: placed.opId, wordId: "a-summer", amount: 100 }]);
  });

  it("却下されたチップは手元へ戻り、理由が出る", () => {
    // Arrange
    const { room, alice } = bettingTerminal();
    const placed = alice.store.set(atoms.placeBet, "a-tears")!;
    room.clock.now = room.core.alarmAt()!;

    // Act
    alice.flush();

    // Assert
    expect(alice.store.get(atoms.returned)).toEqual([
      { kind: "place", opId: placed.opId, wordId: "a-tears", amount: 10 },
    ]);
    expect(alice.store.get(atoms.cardStack("a-tears"))).toEqual([]);
    expect(alice.store.get(atoms.spendable)).toBe(1000);
    expect(alice.store.get(atoms.notice)?.text).toBe("受付は終わりました");
  });

  it("返事待ちの分も残高から引き、残高を超えるチップは送らずに知らせる", () => {
    // Arrange
    const { alice } = bettingTerminal({ ...DEFAULT_SETTINGS, initialCoins: 500 });
    alice.store.set(atoms.selectedChip, 100);
    for (let n = 0; n < 5; n++) alice.store.set(atoms.placeBet, "a-summer");

    // Act
    const placed = alice.store.set(atoms.placeBet, "a-summer");

    // Assert
    expect(placed).toBeNull();
    expect(alice.sent).toHaveLength(5);
    expect(alice.store.get(atoms.spendable)).toBe(0);
    expect(alice.store.get(atoms.notice)?.text).toBe("コインが足りません");
    expect(alice.store.get(atoms.cardRejection("a-summer"))).not.toBeNull();
  });

  it("返事待ちのあいだに同じチームの別の端末のチップが通っても、手持ちは0より下にならず、断られた分は手元に戻る", () => {
    // Arrange
    const { room, network, alice } = bettingTerminal();
    const aliceTab = network.connect(room.alice);
    alice.store.set(atoms.selectedChip, 100);
    alice.store.set(atoms.placeBet, "a-summer");
    alice.store.set(atoms.placeBet, "a-summer");
    aliceTab.store.set(atoms.selectedChip, 500);
    aliceTab.store.set(atoms.placeBet, "a-tears");
    aliceTab.store.set(atoms.placeBet, "a-tears");

    // Act
    aliceTab.flush();
    const whileWaiting = alice.store.get(atoms.spendable);
    alice.flush();

    // Assert
    expect(whileWaiting).toBe(0);
    expect(alice.store.get(atoms.myTeam)?.coins).toBe(0);
    expect(alice.store.get(atoms.spendable)).toBe(0);
    expect(alice.store.get(atoms.pendingOps)).toEqual([]);
    expect(alice.store.get(atoms.returned)).toHaveLength(2);
  });

  it("このラウンドで自チームが賭けた額は、返事待ちを含めて数え、ほかのチームの分は数えない", () => {
    // Arrange
    const { room, network, alice } = bettingTerminal();
    network.send(room.alice, place("a:1", "a-summer", 10));
    network.send(room.bob, place("b:1", "a-summer", 50));
    alice.store.set(atoms.selectedChip, 100);

    // Act
    alice.store.set(atoms.placeBet, "a-tears");

    // Assert
    expect(alice.store.get(atoms.myStake)).toBe(110);
  });

  it("却下されたカードだけを揺らし、賭けた額から外す", () => {
    // Arrange
    const { room, network, alice } = bettingTerminal();
    network.send(room.alice, place("a:1", "a-summer", 10));
    alice.store.set(atoms.selectedChip, 100);
    alice.store.set(atoms.placeBet, "a-tears");
    room.clock.now = room.core.alarmAt()!;

    // Act
    alice.flush();

    // Assert
    expect(alice.store.get(atoms.cardRejection("a-tears"))).not.toBeNull();
    expect(alice.store.get(atoms.cardRejection("a-summer"))).toBeNull();
    expect(alice.store.get(atoms.myStake)).toBe(10);
  });

  it("締切時刻を過ぎたら、サーバーの締め切りが届く前でも置けない", () => {
    // Arrange
    const room = bettingRoom();
    const network = new FakeNetwork(room);
    room.clock.now = room.core.view().deadline!;
    // 締切時刻ちょうど（猶予のうちで、ルームはまだ締めていない）につないだ端末
    const alice = network.connect(room.alice);

    // Act
    const placed = alice.store.set(atoms.placeBet, "a-summer");

    // Assert
    expect(placed).toBeNull();
    expect(alice.sent).toEqual([]);
  });

  it("締切時刻の前なら、端末の時計とサーバーの時計がずれていても置ける（締切はサーバーの時計で比べる）", () => {
    // Arrange: ルームの時計（偽の時計）は端末の時計（本物）より大きく遅れている。ルームの時計で締切の1秒前につないだ
    const room = bettingRoom();
    room.clock.now = room.core.view().deadline! - 1000;
    const alice = new FakeNetwork(room).connect(room.alice);

    // Act
    const placed = alice.store.set(atoms.placeBet, "a-summer");

    // Assert
    expect(placed).not.toBeNull();

    const estimate = atoms.serverNow(alice.store.get(atoms.clockOffset));

    expect(estimate - room.clock.now).toBeGreaterThanOrEqual(0);
    expect(estimate - room.clock.now).toBeLessThan(1000);
  });

  it("同じチップをもう一度送っても（送り直し）、カードには1枚だけ積む", () => {
    // Arrange: 置いたチップが受け付けられたあと、同じメッセージがもう一度ルームに届く
    const { room, network, alice } = bettingTerminal();
    alice.store.set(atoms.placeBet, "a-summer");
    alice.flush();

    // Act: ルームは同じ結果を、送った人にだけもう一度返す
    network.send(room.alice, alice.sent[0]!);

    // Assert
    expect(alice.store.get(atoms.cardStack("a-summer"))).toHaveLength(1);
  });

  it("返事待ちが2枚あるとき、受け付けた返事が届いた1枚だけを確定して見せる", () => {
    // Arrange
    const { alice } = bettingTerminal();
    alice.store.set(atoms.placeBet, "a-summer");
    alice.store.set(atoms.placeBet, "a-tears");

    // Act: 先の1枚だけがルームに届き、返事が来た
    alice.flush(1);

    // Assert
    expect(alice.store.get(atoms.cardStack("a-summer"))).toMatchObject([{ opId: opIdOf(alice, 0), pending: false }]);
    expect(alice.store.get(atoms.cardStack("a-tears"))).toMatchObject([{ opId: opIdOf(alice, 1), pending: true }]);
  });

  it("同じカードで続けて却下されたら、そのたびに新しい却下の印になる（カードを2回揺らす）", () => {
    // Arrange: 夏に2枚置き、締切を過ぎてから1枚ずつ届いて、どちらも却下される
    const { room, alice } = bettingTerminal();
    alice.store.set(atoms.placeBet, "a-summer");
    alice.store.set(atoms.placeBet, "a-summer");
    room.clock.now = room.core.alarmAt()!;
    alice.flush(1);
    const first = alice.store.get(atoms.cardRejection("a-summer"));

    // Act
    alice.flush();

    // Assert
    expect(first).not.toBeNull();
    expect(alice.store.get(atoms.cardRejection("a-summer"))).not.toBeNull();
    expect(alice.store.get(atoms.cardRejection("a-summer"))).not.toBe(first);
  });

  it("残高を超えるタップを続けても、そのたびに新しい却下の印になる", () => {
    // Arrange: 初めのコイン 500 で 500 を置き、返事を待つあいだにもう一度タップした
    const { alice } = bettingTerminal({ ...DEFAULT_SETTINGS, initialCoins: 500 });
    alice.store.set(atoms.selectedChip, 500);
    alice.store.set(atoms.placeBet, "a-summer");
    alice.store.set(atoms.placeBet, "a-summer");
    const first = alice.store.get(atoms.cardRejection("a-summer"));

    // Act
    alice.store.set(atoms.placeBet, "a-summer");

    // Assert
    expect(first).not.toBeNull();
    expect(alice.store.get(atoms.cardRejection("a-summer"))).not.toBeNull();
    expect(alice.store.get(atoms.cardRejection("a-summer"))).not.toBe(first);
  });

  it("却下の印は、次の局面が届いたら消える", () => {
    // Arrange: 締切を過ぎて届いたチップが却下された
    const { room, network, alice } = bettingTerminal();
    alice.store.set(atoms.placeBet, "a-summer");
    room.clock.now = room.core.alarmAt()!;
    alice.flush();

    // Act
    network.go(room.alice, { kind: "reveal" });

    // Assert
    expect(alice.store.get(atoms.cardRejection("a-summer"))).toBeNull();
  });

  it("同じチームのほかの人が先に置いて残高を超えたチップは、コインが足りないと知らせて手元へ戻す", () => {
    // Arrange: 初めのコイン 500。アリスが 500 を置いて返事を待つあいだに、同じチームのキャロルが 10 を置いた
    const room = lobbyRoom({ ...DEFAULT_SETTINGS, initialCoins: 500 });
    const carol = joinAs(room.core, "キャロル", "t1");
    room.go({ kind: "startGame" });
    room.go({ kind: "changeArtist", artistId: "artist-a" });
    room.go({ kind: "showTitle", songId: "a1" });
    room.go({ kind: "betStart" });
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);
    alice.store.set(atoms.selectedChip, 500);
    alice.store.set(atoms.placeBet, "a-summer");
    network.send(carol, place("c:1", "a-tears", 10));

    // Act
    alice.flush();

    // Assert
    expect(alice.store.get(atoms.notice)?.text).toBe("コインが足りません");
    expect(alice.store.get(atoms.returned)).toMatchObject([{ wordId: "a-summer", amount: 500 }]);
  });

  it("受付中でなければ置けない", () => {
    // Arrange
    const { alice } = lockedTerminal();

    // Act
    const placed = alice.store.set(atoms.placeBet, "a-summer");

    // Assert
    expect(placed).toBeNull();
    expect(alice.sent).toEqual([]);
  });
});

describe("チップを外す", () => {
  /** アリスが2枚、ボブが1枚置いた受付中のルーム。アリスの最後の1枚は「涙」の 50。 */
  function withChips() {
    const terminal = bettingTerminal();
    const { room, network } = terminal;
    network.send(room.alice, place("a:1", "a-summer", 10));
    network.send(room.bob, place("b:1", "a-summer", 10));
    network.send(room.alice, place("a:2", "a-tears", 50));
    return terminal;
  }

  it("明細から自分の古い1枚を選び、本人の端末でだけ成功時に戻す", () => {
    // Arrange
    const { alice, network, room } = withChips();
    const bob = network.connect(room.bob);

    // Act
    alice.store.set(atoms.undoChip, "a:1");
    const repeat = alice.store.set(atoms.undoChip, "a:1");
    const foreign = alice.store.set(atoms.undoChip, "b:1");
    const stale = alice.store.set(atoms.undoLast, "a:1");
    const pending = alice.store.get(atoms.betRows);
    const early = alice.store.get(atoms.returned);
    alice.flush();

    // Assert
    expect([repeat, foreign, stale]).toEqual([null, null, null]);
    expect(pending.find((row) => row.opId === "a:1")?.status).toBe("返還中");
    expect(early).toEqual([]);
    expect(alice.store.get(atoms.returned)).toMatchObject([{ opId: "a:1", amount: 10 }]);
    expect(bob.store.get(atoms.returned)).toEqual([]);
    expect(alice.store.get(atoms.personalStake)).toBe(50);
    expect(alice.store.get(atoms.cardStake("a-summer"))).toBe(0);
  });

  it("明細は他チームを含めず、同じチームのチップを自分の金額に足さない", () => {
    // Arrange
    const room = lobbyRoom();
    const carol = joinAs(room.core, "キャロル", "t1");
    room.go({ kind: "startGame" });
    room.go({ kind: "changeArtist", artistId: "artist-a" });
    room.go({ kind: "showTitle", songId: "a1" });
    room.go({ kind: "betStart" });
    const network = new FakeNetwork(room);
    const { store } = network.connect(room.alice);

    // Act
    network.send(carol, place("c:1", "a-tears", 100));
    network.send(room.bob, place("b:1", "a-tears", 500));
    network.send(room.alice, place("a:1", "a-tears", 50));

    // Assert
    expect(store.get(atoms.betRows)).toMatchObject([
      { opId: "c:1", mine: false, status: "" },
      { opId: "a:1", mine: true, status: "" },
    ]);
    expect(store.get(atoms.myStake)).toBe(150);
    expect(store.get(atoms.cardStake("a-tears"))).toBe(50);
    expect(store.get(atoms.personalStake)).toBe(50);
    expect(store.get(atoms.refundSummary)).toBe("");
    expect(store.set(atoms.undoChip, "c:1")).toBeNull();
  });

  it("返還の演出は自分の操作に対応するチップに限る", () => {
    // Arrange
    const { alice, room, network } = withChips();
    const accepted = alice.store.set(atoms.undoLast, "a:2");

    // Act
    network.send(room.bob, undoChip("b:2", "b:1"));
    const before = alice.store.get(atoms.returned);
    alice.flush();

    // Assert
    expect(accepted?.opId).toBe("a:2");
    expect(before).toEqual([]);
    expect(alice.store.get(atoms.returned)).toMatchObject([{ opId: "a:2", wordId: "a-tears", amount: 50 }]);
  });

  it("データセットが届く前は、取り消すチップと明細をワードの ID で示す", () => {
    // Arrange
    const { alice } = withChips();
    const shown = {
      target: alice.store.get(atoms.undoTarget),
      rows: alice.store.get(atoms.betRows).map((row) => row.text),
    };

    // Act
    alice.store.set(atoms.data, []);

    // Assert
    expect(shown).toEqual({
      target: { text: "涙", amount: 50, sending: false },
      rows: ["夏", "涙"],
    });
    expect(alice.store.get(atoms.undoTarget)).toEqual({ text: "a-tears", amount: 50, sending: false });
    expect(alice.store.get(atoms.betRows).map((row) => row.text)).toEqual(["a-summer", "a-tears"]);
  });

  it("送信中のチップがあれば、取り消しボタンはそのチップを送信中として示す", () => {
    // Arrange
    const { alice } = withChips();

    // Act
    alice.store.set(atoms.selectedChip, 100);
    alice.store.set(atoms.placeBet, "a-summer");

    // Assert
    expect(alice.store.get(atoms.undoTarget)).toEqual({ text: "夏", amount: 100, sending: true });
    expect(alice.store.get(atoms.lastChip)).toBeNull();
  });

  it("最新のチップの取り消しが断られたら、そのカードだけを揺らす", () => {
    // Arrange
    const { alice } = withChips();
    alice.store.set(atoms.undoLast, "a:2");

    // Act
    alice.receive(JSON.stringify({ type: "bet.rejected", opId: opIdOf(alice, 0), reason: "closed" }));

    // Assert
    expect(alice.store.get(atoms.cardRejection("a-tears"))).not.toBeNull();
    expect(alice.store.get(atoms.cardRejection("a-summer"))).toBeNull();
    expect(alice.store.get(atoms.lastChip)?.opId).toBe("a:2");
    expect(alice.store.get(atoms.notice)?.text).toBe("受付は終わりました");
  });

  it("無効な賭けの拒否は取り消しの失敗と区別する", () => {
    // Arrange
    const { alice } = withChips();
    alice.store.set(atoms.placeBet, "unknown");

    // Act
    alice.flush();

    // Assert
    expect(alice.store.get(atoms.notice)?.text).toBe("賭けられませんでした");
  });

  it("明細で消えたチップと切断中のチップは戻せない", () => {
    // Arrange
    const { alice } = withChips();

    // Act
    const missing = alice.store.set(atoms.undoChip, "missing");
    alice.drop();
    const offline = alice.store.set(atoms.undoChip, "a:1");

    // Assert
    expect([missing, offline]).toEqual([null, null]);
    expect(alice.sent).toEqual([]);
  });

  it("未確定のチップが見えているとき、前のチップに取り消しを送らない", () => {
    // Arrange
    const { alice } = withChips();
    alice.store.set(atoms.placeBet, "a-summer");

    // Act
    const target = alice.store.set(atoms.undoLast);
    const rows = alice.store.get(atoms.betRows);

    // Assert
    expect(target).toBeNull();
    expect(rows.map((row) => row.status)).toEqual(["", "", "送信中"]);
    expect(alice.store.get(atoms.personalStake)).toBe(70);
    expect(alice.store.get(atoms.cardStake("a-summer"))).toBe(20);
    expect(alice.sent).toHaveLength(1);
  });

  it("全額返還は確認するまで送らない", () => {
    // Arrange
    const { alice } = withChips();

    // Act
    alice.store.set(atoms.requestAdmin, { kind: "abort" });

    // Assert
    expect(alice.sent).toEqual([]);
    expect(alice.store.get(atoms.confirm)).toEqual({ kind: "abort" });
    expect(alice.store.get(atoms.refundSummary)).toContain("2チーム・2人の合計70枚");
  });

  it("取り消しは自分の最後の1枚で、返事が来るまで取り消し中として見せ、外したチップを返す", () => {
    // Arrange
    const { alice } = withChips();

    // Act
    const undone = alice.store.set(atoms.undoLast);

    // Assert
    expect(undone).toMatchObject({ opId: "a:2", wordId: "a-tears", teamId: "t1", amount: 50 });
    expect(alice.sent).toEqual([{ type: "bet.undo", opId: opIdOf(alice, 0), target: "a:2" }]);
    expect(alice.store.get(atoms.cardStack("a-tears"))).toMatchObject([{ opId: "a:2", pending: true }]);
    expect(alice.store.get(atoms.lastChip)?.opId).toBe("a:1");
  });

  it("取り消しの返事を待つあいだは、手持ちを変えない（外すまでチップは置いたまま）", () => {
    // Arrange
    const { alice } = withChips();

    // Act
    alice.store.set(atoms.undoLast);

    // Assert
    expect(alice.store.get(atoms.spendable)).toBe(940);
  });

  it("取り消しを受け付けた返事が届いたら、カードから外して残高に戻す", () => {
    // Arrange
    const { alice } = withChips();
    alice.store.set(atoms.undoLast);

    // Act
    alice.flush();

    // Assert
    expect(alice.store.get(atoms.cardStack("a-tears"))).toEqual([]);
    expect(alice.store.get(atoms.myTeam)?.coins).toBe(990);
  });

  /** アリスが夏に 10 と 50 を置いた受付中のルーム。 */
  function sameCard() {
    const terminal = bettingTerminal();
    terminal.network.send(terminal.room.alice, place("a:1", "a-summer", 10));
    terminal.network.send(terminal.room.alice, place("a:2", "a-summer", 50));
    return terminal;
  }

  it("同じカードに2枚あるとき、取り消しの返事を待つあいだは最後の1枚だけを取り消し中として見せる", () => {
    // Arrange: 2枚の山を描いたあと
    const { alice } = sameCard();
    alice.store.get(atoms.cardStack("a-summer"));

    // Act
    alice.store.set(atoms.undoLast);

    // Assert
    expect(alice.store.get(atoms.cardStack("a-summer"))).toMatchObject([
      { opId: "a:1", pending: false },
      { opId: "a:2", pending: true },
    ]);
  });

  it("同じカードに2枚あるとき、取り消しを受け付けた返事が届いたら、外したチップだけをカードから外す", () => {
    // Arrange
    const { alice } = sameCard();
    alice.store.set(atoms.undoLast);

    // Act
    alice.flush();

    // Assert
    expect(alice.store.get(atoms.cardStack("a-summer")).map((chip) => chip.opId)).toEqual(["a:1"]);
  });

  /** 端末に届いた、取り消しを受け付けた知らせ。 */
  const undoReplies = (terminal: Terminal) =>
    terminal.received.filter((message) => message.type === "bet.applied" && message.op.kind === "undo");

  it("同じ取り消しがもう一度ルームに届いても、外れるのは1枚だけで、同じ返事がもう一度届く", () => {
    // Arrange: 取り消しを受け付けた返事が届いたあと
    const { room, network, alice } = withChips();
    alice.store.set(atoms.undoLast);
    alice.flush();

    // Act: 回線が同じメッセージをもう一度ルームに届けた
    network.send(room.alice, alice.sent[0]!);

    // Assert
    const [first, second] = undoReplies(alice);

    expect(second).toEqual(first);
    expect(alice.store.get(atoms.cardStack("a-tears"))).toEqual([]);
    expect(alice.store.get(atoms.cardStack("a-summer")).map((chip) => chip.opId)).toEqual(["a:1", "b:1"]);
    expect(alice.store.get(atoms.myTeam)?.coins).toBe(990);
    expect(alice.store.get(atoms.notice)).toBeNull();
    expect(room.core.view().bets.map((bet) => bet.opId)).toEqual(["a:1", "b:1"]);
  });

  it("続けてもう一度取り消すと（別の操作番号）、次の1枚も外れる", () => {
    // Arrange: 涙の 50 を外した返事が届いたあと
    const { room, alice } = withChips();
    alice.store.set(atoms.undoLast);
    alice.flush();

    // Act
    alice.store.set(atoms.undoLast);
    alice.flush();

    // Assert
    expect(opIdOf(alice, 1)).not.toBe(opIdOf(alice, 0));
    expect(alice.store.get(atoms.cardStack("a-summer")).map((chip) => chip.opId)).toEqual(["b:1"]);
    expect(alice.store.get(atoms.myTeam)?.coins).toBe(1000);
    expect(room.core.view().bets.map((bet) => bet.opId)).toEqual(["b:1"]);
  });

  it("返事を受ける前に切れ、つなぎ直したあとに同じ取り消しがルームに届いても、外れるのは1枚で、断られずに同じ返事が届く", () => {
    // Arrange: 取り消しはルームに届いたが、返事を受ける前に切れて、つなぎ直した
    const { room, network, alice } = withChips();
    alice.store.set(atoms.undoLast);
    alice.drop({ reached: 1 });
    alice.reconnect();

    // Act: 回線が同じメッセージをもう一度ルームに届けた
    network.send(room.alice, alice.sent[0]!);

    // Assert
    expect(alice.received.at(-1)).toEqual({
      type: "bet.applied",
      op: { kind: "undo", opId: opIdOf(alice, 0), target: "a:2" },
      teamId: "t1",
      coins: 990,
      demo: false,
    });
    expect(alice.store.get(atoms.cardStack("a-tears"))).toEqual([]);
    expect(alice.store.get(atoms.cardStack("a-summer")).map((chip) => chip.opId)).toEqual(["a:1", "b:1"]);
    expect(alice.store.get(atoms.myTeam)?.coins).toBe(990);
    expect(alice.store.get(atoms.notice)).toBeNull();
  });

  it("ほかのタブが先に外したチップを外そうとしたら、賭けられなかったと知らせる", () => {
    // Arrange: アリスの2つのタブが、同じ最後の1枚を外そうとした。ほかのタブの取り消しが先に届いた
    const { room, network, alice } = bettingTerminal();
    network.send(room.alice, place("a:1", "a-summer", 10));
    const otherTab = network.connect(room.alice);
    alice.store.set(atoms.undoLast);
    otherTab.store.set(atoms.undoLast);
    otherTab.flush();

    // Act
    alice.flush();

    // Assert
    expect(alice.store.get(atoms.notice)?.text).toBe("このチップはもう戻せません");
  });

  it("ほかの人のチップを外せないと断られたら、そう知らせる", () => {
    // Arrange: 端末が外すのは自分の最後の1枚だけ（lastChip）なので、本物のルームがこの端末の取り消しを notYours で
    // 断ることはない（ほかの人のチップを指す取り消しを、この端末は作れない）。理由ごとの知らせの文を確かめるため、
    // 返事待ちの取り消しへの断りの1通だけを手で作って届ける
    const { room, network, alice } = bettingTerminal();
    network.send(room.alice, place("a:1", "a-summer", 10));
    alice.store.set(atoms.undoLast);

    // Act
    alice.receive(JSON.stringify({ type: "bet.rejected", opId: opIdOf(alice, 0), reason: "notYours" }));

    // Assert
    expect(alice.store.get(atoms.notice)?.text).toBe("他の人のチップは取り消せません");
    expect(alice.store.get(atoms.cardRejection("a-summer"))).not.toBeNull();
    expect(alice.store.get(atoms.returned)).toEqual([]);
    expect(alice.store.get(atoms.lastChip)?.opId).toBe("a:1");
  });

  it("受付中でなければ外せない", () => {
    // Arrange
    const { room, alice } = lockedTerminal([["alice", "a:1", "a-summer", 10]]);

    // Act
    const undone = alice.store.set(atoms.undoLast);

    // Assert
    expect(undone).toBeNull();
    expect(alice.sent).toEqual([]);
    expect(alice.store.get(atoms.lastChip)).toBeNull();
    expect(room.core.view().bets).toHaveLength(1);
  });

  it("締切時刻を過ぎたら、サーバーの締め切りが届く前でも外せない", () => {
    // Arrange
    const room = bettingRoom();
    const network = new FakeNetwork(room);
    network.send(room.alice, place("a:1", "a-summer", 10));
    room.clock.now = room.core.view().deadline!;
    const alice = network.connect(room.alice);

    // Act
    const undone = alice.store.set(atoms.undoLast);

    // Assert
    expect(undone).toBeNull();
    expect(alice.sent).toEqual([]);
    expect(alice.store.get(atoms.lastChip)?.opId).toBe("a:1");
  });
});

describe("ほかの端末の操作", () => {
  /** 夏にアリスのチップが1枚ある受付中のルームの、アリスの端末と、ボブが涙に 50 を置こうとしている端末。 */
  function twoTeams() {
    const terminal = bettingTerminal();
    terminal.network.send(terminal.room.alice, place("a:1", "a-summer", 10));
    const bob = terminal.network.connect(terminal.room.bob);
    bob.store.set(atoms.selectedChip, 50);
    bob.store.set(atoms.placeBet, "a-tears");
    return { ...terminal, bob };
  }

  it("ほかのチームのチップが届いたら、そのカードに積み、順位を並べ直す", () => {
    // Arrange
    const { alice, bob } = twoTeams();

    // Act
    bob.flush();

    // Assert
    expect(alice.store.get(atoms.cardStack("a-tears"))).toMatchObject([{ teamId: "t2", amount: 50, pending: false }]);
    expect(alice.store.get(atoms.ranking).map(({ team, rank }) => [team.id, rank])).toEqual([
      ["t1", 1],
      ["t2", 2],
    ]);
  });

  it("チップが届いても、変わっていないカード、曲の情報、盤面、局面は同じものを返す（描き直さない）", () => {
    // Arrange
    const { alice, bob } = twoTeams();
    const before = {
      stack: alice.store.get(atoms.cardStack("a-summer")),
      table: alice.store.get(atoms.table),
      board: alice.store.get(atoms.board),
      phase: alice.store.get(atoms.phase),
    };

    // Act
    bob.flush();

    // Assert
    expect(alice.store.get(atoms.cardStack("a-summer"))).toBe(before.stack);
    expect(alice.store.get(atoms.table)).toBe(before.table);
    expect(alice.store.get(atoms.board)).toBe(before.board);
    expect(alice.store.get(atoms.phase)).toBe(before.phase);
  });

  it("ほかのチームの人が取り消したチップは、そのカードから外し、そのチームの残高を戻す", () => {
    // Arrange: ボブが涙に置いた 50 がアリスの端末にも届き、ボブがそれを取り消した
    const { alice, bob } = twoTeams();
    bob.flush();
    bob.store.set(atoms.undoLast);

    // Act
    bob.flush();

    // Assert
    expect(alice.store.get(atoms.cardStack("a-tears"))).toEqual([]);
    expect(alice.store.get(atoms.roomTeams)?.find((team) => team.id === "t2")?.coins).toBe(1000);
  });

  it("同じカードに2枚目が届いたら、山は2枚になる", () => {
    // Arrange
    const { room, network, alice } = twoTeams();
    alice.store.get(atoms.cardStack("a-summer"));

    // Act
    network.send(room.bob, place("b:1", "a-summer", 50));

    // Assert
    expect(alice.store.get(atoms.cardStack("a-summer")).map((chip) => chip.opId)).toEqual(["a:1", "b:1"]);
  });

  it("枚数が同じでも、チップが入れ替わったら新しいチップの山にする", () => {
    // Arrange: ボブが涙に置いたチップを、アリスの画面が描いたあとで外した（そのあいだ画面は描き直していない）
    const { room, network, alice } = bettingTerminal();
    network.send(room.bob, place("b:1", "a-tears", 10));
    alice.store.get(atoms.cardStack("a-tears"));
    network.send(room.bob, undoChip("b:2", "b:1"));

    // Act: ボブが同じ額を置き直した
    network.send(room.bob, place("b:3", "a-tears", 10));

    // Assert
    expect(alice.store.get(atoms.cardStack("a-tears")).map((chip) => chip.opId)).toEqual(["b:3"]);
  });

  it("同じ参加証のほかのタブで置いたチップの却下は、そのタブでだけ知らせ、この端末の返事待ちは残す", () => {
    // Arrange: この端末も涙に置いて返事を待っている
    const { room, network, alice } = bettingTerminal();
    alice.store.set(atoms.placeBet, "a-tears");
    const otherTab = network.connect(room.alice);
    otherTab.store.set(atoms.placeBet, "a-summer");
    room.clock.now = room.core.alarmAt()!;

    // Act
    otherTab.flush();

    // Assert
    expect(alice.store.get(atoms.cardStack("a-tears"))).toMatchObject([{ opId: opIdOf(alice, 0), pending: true }]);
    expect(alice.store.get(atoms.notice)).toBeNull();
    expect(alice.store.get(atoms.cardRejection("a-summer"))).toBeNull();
    expect(alice.store.get(atoms.returned)).toEqual([]);
    expect(otherTab.store.get(atoms.notice)?.text).toBe("受付は終わりました");
  });

  it("同じ参加証のほかのタブで押した司会者の操作の却下は、そのタブでだけ知らせる", () => {
    // Arrange
    const { room, network, alice } = lockedTerminal();
    const otherTab = network.connect(room.alice);
    otherTab.store.set(atoms.admin, { kind: "betStart" });

    // Act
    otherTab.flush();

    // Assert
    expect(alice.store.get(atoms.notice)).toBeNull();
    expect(otherTab.store.get(atoms.notice)?.text).toBe("現在はその操作を行えません");
  });
});

describe("つなぎ直し", () => {
  it("切れているあいだは賭けられない", () => {
    // Arrange
    const { alice } = bettingTerminal();

    // Act
    alice.drop();

    // Assert
    expect(alice.store.get(atoms.connection)).toBe("reconnecting");
    expect(alice.store.get(atoms.canBet)).toBe(false);
  });

  it("つなぎ直したら、局面に入っていない返事待ちを手元へ戻し、入っているものは確定して見せる", () => {
    // Arrange
    const { alice } = bettingTerminal();
    alice.store.set(atoms.placeBet, "a-summer");
    alice.store.set(atoms.placeBet, "a-tears");
    // 1枚目はルームに届いたが、返事が届く前に切れた
    alice.drop({ reached: 1 });

    // Act
    alice.reconnect();

    // Assert
    expect(alice.store.get(atoms.cardStack("a-summer"))).toMatchObject([{ opId: opIdOf(alice, 0), pending: false }]);
    expect(alice.store.get(atoms.cardStack("a-tears"))).toEqual([]);
    expect(alice.store.get(atoms.returned)).toEqual([
      { kind: "place", opId: opIdOf(alice, 1), wordId: "a-tears", amount: 10 },
    ]);
    expect(alice.store.get(atoms.spendable)).toBe(990);
  });

  it("取り消しの返事を待つあいだに切れ、つなぎ直したときは、外していないチップを手元へ戻さない", () => {
    // Arrange
    const { room, network, alice } = bettingTerminal();
    network.send(room.alice, place("a:1", "a-summer", 10));
    alice.store.set(atoms.undoLast);
    alice.drop();

    // Act
    alice.reconnect();

    // Assert
    expect(alice.store.get(atoms.cardStack("a-summer"))).toMatchObject([{ opId: "a:1", pending: false }]);
    expect(alice.store.get(atoms.returned)).toEqual([]);
  });

  it("つなぎ直して戻すチップがなければ、飛ばす側に知らせない", () => {
    // Arrange
    const { alice } = bettingTerminal();
    alice.drop();
    let told = 0;
    alice.store.sub(atoms.returned, () => {
      told += 1;
    });

    // Act
    alice.reconnect();

    // Assert
    expect(told).toBe(0);
  });

  it("つながっているあいだに届いた局面では、返事待ちを消さない", () => {
    // Arrange
    const { room, network, alice } = bettingTerminal();
    alice.store.set(atoms.placeBet, "a-summer");

    // Act: ほかのタブの名前の変更（開始後は断られ、本人に今の局面が届く）
    network.send(room.alice, { type: "member.update", nickname: "改名" });

    // Assert
    expect(alice.store.get(atoms.cardStack("a-summer"))).toMatchObject([{ pending: true }]);
    expect(alice.store.get(atoms.spendable)).toBe(990);
    expect(alice.store.get(atoms.returned)).toEqual([]);
  });

  it.for([
    {
      name: "同じ曲で締め切ったあとなら、届いていないチップを戻す",
      meanwhile: (network: FakeNetwork) => network.alarm(),
      returned: ["a-summer"],
    },
    {
      name: "同じ曲の開示まで進んでいたら、戻さない（届いて精算まで済んだかもしれない）",
      meanwhile: (network: FakeNetwork) => {
        network.alarm();
        network.go(network.room.core.view().members[0]!.id, { kind: "reveal" });
      },
      returned: [],
    },
    {
      name: "中断されて同じ曲の曲名表示に戻っていたら、戻さない（チップは払い戻された）",
      meanwhile: (network: FakeNetwork) => network.go(network.room.core.view().members[0]!.id, { kind: "abort" }),
      returned: [],
    },
    {
      name: "中断されて、曲名表示を取り消して別の曲の受付中になっていたら、戻さない（流した曲の数は同じ）",
      meanwhile: (network: FakeNetwork) => {
        const host = network.room.core.view().members[0]!.id;
        network.go(host, { kind: "abort" });
        network.go(host, { kind: "undo" });
        network.go(host, { kind: "showTitle", songId: "a2" });
        network.go(host, { kind: "betStart" });
      },
      returned: [],
    },
    {
      name: "次の曲に進んでいたら、戻さない",
      meanwhile: (network: FakeNetwork) => {
        const host = network.room.core.view().members[0]!.id;
        network.alarm();
        network.go(host, { kind: "reveal" });
        network.go(host, { kind: "nextSong", songId: "a2" });
        network.go(host, { kind: "betStart" });
      },
      returned: [],
    },
  ])("切れているあいだに局面が進んだとき: $name", ({ meanwhile, returned }) => {
    // Arrange
    const { network, alice } = bettingTerminal();
    alice.store.set(atoms.placeBet, "a-summer");
    alice.drop();
    meanwhile(network);

    // Act
    alice.reconnect();

    // Assert
    expect(alice.store.get(atoms.returned).map((chip) => chip.wordId)).toEqual(returned);
    expect(alice.store.get(atoms.spendable)).toBe(alice.store.get(atoms.myTeam)?.coins);
  });
});

describe("つなぎ直し（同じ ID の曲を持つ2人の歌手）", () => {
  it("切れているあいだに、ほかの歌手の同じ ID の曲の受付中になっていたら、戻さない（流した曲の数が違う）", () => {
    // Arrange: 2人の歌手が、どちらも同じ ID の曲を持つ。1人目の曲で置いて返事を待つあいだに切れ、
    // そのあいだに開示して歌手を替え、2人目の同じ ID の曲の受付になった
    const [shared] = artistA.songs;
    const second = { ...artistB, songs: [{ ...artistB.songs[0]!, id: shared!.id }] };
    const room = startedRoom(DEFAULT_SETTINGS, artistA.artist.id, [artistA, second]);
    room.go({ kind: "showTitle", songId: shared!.id });
    room.go({ kind: "betStart" });
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);
    alice.store.set(atoms.placeBet, alice.store.get(atoms.board)[0]!.id);
    alice.drop();
    network.alarm();
    room.go({ kind: "reveal" });
    room.go({ kind: "changeArtist", artistId: second.artist.id });
    room.go({ kind: "showTitle", songId: shared!.id });
    room.go({ kind: "betStart" });

    // Act
    alice.reconnect();

    // Assert
    expect(alice.store.get(atoms.table).song?.id).toBe(shared!.id);
    expect(alice.store.get(atoms.returned)).toEqual([]);
  });
});

describe("手元へ戻すチップ", () => {
  /** 受付中に2枚置き、締切を過ぎてから届けた（どちらも closed で却下される）。 */
  function twoRejected() {
    const terminal = bettingTerminal();
    terminal.alice.store.set(atoms.placeBet, "a-summer");
    terminal.alice.store.set(atoms.placeBet, "a-tears");
    terminal.room.clock.now = terminal.room.core.alarmAt()!;
    return terminal;
  }

  it("続けて却下されたら、どちらも戻す（前の知らせを上書きしない）", () => {
    // Arrange
    const { alice } = twoRejected();

    // Act
    alice.flush();

    // Assert
    expect(alice.store.get(atoms.returned).map((chip) => chip.wordId)).toEqual(["a-summer", "a-tears"]);
  });

  it("局面の種類が変わらない局面が届いても、まだ飛ばしていない戻すチップは捨てない", () => {
    // Arrange
    const { room, network, alice } = twoRejected();
    alice.flush();

    // Act: 受付終了のまま、名前の変更を断られて今の局面が届く
    network.send(room.alice, { type: "member.update", nickname: "改名" });

    // Assert
    expect(alice.store.get(atoms.returned).map((chip) => chip.wordId)).toEqual(["a-summer", "a-tears"]);
  });

  it("飛ばす側（session.ts）が受けて空にしたら、同じ局面がまた届いても出し直さない", () => {
    // Arrange
    const { room, network, alice } = twoRejected();
    alice.flush();
    alice.store.set(atoms.returned, []);

    // Act
    network.send(room.alice, { type: "member.update", nickname: "改名" });

    // Assert
    expect(alice.store.get(atoms.returned)).toEqual([]);
  });

  it("飛ばす前に局面が変わったら、もうカードの上にないので捨てる", () => {
    // Arrange
    const { room, network, alice } = twoRejected();
    alice.flush();

    // Act
    network.go(room.alice, { kind: "reveal" });

    // Assert
    expect(alice.store.get(atoms.returned)).toEqual([]);
  });
});

describe("デモ", () => {
  /** 待機の局面でデモを開いたルームと、アリスの端末。 */
  function practicing() {
    const room = startedRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);
    network.go(room.alice, { kind: "demoStart" });
    return { room, network, alice };
  }

  it("デモを開いたら、練習の盤面で賭けられる", () => {
    // Arrange
    const room = startedRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);

    // Act
    network.go(room.alice, { kind: "demoStart" });

    // Assert
    expect(alice.store.get(atoms.screen)).toBe("board");
    expect(alice.store.get(atoms.stage)).toBe("practicing");
    expect(alice.store.get(atoms.table)).toMatchObject({ demo: true, open: true });
    expect(alice.store.get(atoms.board).map((word) => word.id)).toContain("d1");
  });

  it("デモの賭けは練習用の残高から引き、本番の残高は変わらない", () => {
    // Arrange
    const { alice } = practicing();
    alice.store.set(atoms.selectedChip, 500);
    alice.store.set(atoms.placeBet, "d1");

    // Act
    alice.flush();

    // Assert
    expect(alice.store.get(atoms.myTeam)?.coins).toBe(500);
    expect(alice.store.get(atoms.roomTeams)?.[0]?.coins).toBe(1000);
    expect(alice.store.get(atoms.cardStack("d1"))).toMatchObject([{ amount: 500, pending: false }]);
    expect(alice.store.get(atoms.result)).toBeNull();
  });

  it.for([
    { name: "練習の最中のままなら、届いていない練習のチップを戻す", meanwhile: [], returned: ["d1"] },
    { name: "練習の開示まで進んでいたら、戻さない", meanwhile: [{ kind: "demoReveal" }], returned: [] },
  ] as const)("練習で置いて返事を待つあいだに切れ、つなぎ直したとき: $name", ({ meanwhile, returned }) => {
    // Arrange
    const { room, network, alice } = practicing();
    alice.store.set(atoms.placeBet, "d1");
    alice.drop();
    for (const action of meanwhile) network.go(room.alice, action);

    // Act
    alice.reconnect();

    // Assert
    expect(alice.store.get(atoms.returned).map((chip) => chip.wordId)).toEqual(returned);
  });

  it("練習の開示を受けたあとで切れ、やり直しの練習でつなぎ直したら、前の練習の返事待ちは戻さない（精算された）", () => {
    // Arrange: 練習で置いて返事を待つうちに、練習の開示を受け、そのあと切れた。そのあいだにやり直した
    const { room, network, alice } = practicing();
    alice.store.set(atoms.placeBet, "d1");
    network.go(room.alice, { kind: "demoReveal" });
    alice.drop();
    network.go(room.alice, { kind: "demoRetry" });

    // Act
    alice.reconnect();

    // Assert
    expect(alice.store.get(atoms.returned)).toEqual([]);
  });

  it("デモの開示の結果も、練習の盤面と賭けから端末で出す（きみ 500 × 2 = 1000）", () => {
    // Arrange
    const { room, network, alice } = practicing();
    alice.store.set(atoms.selectedChip, 500);
    alice.store.set(atoms.placeBet, "d1");
    alice.flush();

    // Act
    network.go(room.alice, { kind: "demoReveal" });

    // Assert
    expect(alice.store.get(atoms.result)).toEqual({
      answers: ["d1", "d3", "d6", "d7"],
      payouts: { t1: 1000 },
      deltas: { t1: 500 },
    });
    expect(alice.store.get(atoms.table)).toMatchObject({ demo: true, open: false });
    expect(alice.store.get(atoms.screen)).toBe("board");
  });

  /** ロビーで司会者（アリス）がデモを開いたルームと、アリスとボブの端末。 */
  function lobbyDemo() {
    const room = lobbyRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);
    const bob = network.connect(room.bob);
    network.go(room.alice, { kind: "demoStart" });
    return { room, network, alice, bob };
  }

  it("参加者が練習の盤面に置いたチップは、司会者の端末のそのカードにも積む", () => {
    // Arrange
    const { alice, bob } = lobbyDemo();
    bob.store.set(atoms.selectedChip, 100);
    bob.store.set(atoms.placeBet, "d1");

    // Act
    bob.flush();

    // Assert
    expect(alice.store.get(atoms.cardStack("d1"))).toMatchObject([{ teamId: "t2", amount: 100, pending: false }]);
  });

  it("司会者がデモの答え合わせすると、参加者の端末にも練習の結果を出す（盤面のまま。きみ 100 × 2 = 200）", () => {
    // Arrange: ボブが練習の盤面のきみに 100 を置いた
    const { room, network, bob } = lobbyDemo();
    bob.store.set(atoms.selectedChip, 100);
    bob.store.set(atoms.placeBet, "d1");
    bob.flush();

    // Act
    network.go(room.alice, { kind: "demoReveal" });

    // Assert
    expect(bob.store.get(atoms.stage)).toBe("practiceRevealed");
    expect(bob.store.get(atoms.result)?.payouts).toEqual({ t2: 200 });
    expect(bob.store.get(atoms.screen)).toBe("board");
  });

  it("司会者がデモを終えると、参加者の端末はデモを開いたロビーに戻る", () => {
    // Arrange
    const { room, network, bob } = lobbyDemo();

    // Act
    network.go(room.alice, { kind: "demoEnd" });

    // Assert
    expect(bob.store.get(atoms.stage)).toBe("lobby");
    expect(bob.store.get(atoms.screen)).toBe("lobby");
    expect(bob.store.get(atoms.table)).toMatchObject({ demo: false });
  });
});

describe("司会者の操作", () => {
  it.for<AdminAction>([
    { kind: "reveal" },
    { kind: "syncEnd" },
    { kind: "final" },
    { kind: "end" },
    { kind: "playAgain" },
    { kind: "close" },
  ])("大事な操作は確認を挟み、聞くことを出して、まだ送らない: $kind", (action) => {
    // Arrange
    const { alice } = lockedTerminal();

    // Act
    alice.store.set(atoms.requestAdmin, action);

    // Assert
    expect(alice.store.get(atoms.confirm)).toEqual(action);
    expect(CONFIRM_QUESTION[action.kind]).toMatch(/？$/u);
    expect(alice.sent).toEqual([]);
  });

  it("確認する操作のうち、取り消しで戻せないのは、中断、同期終了、もう一度遊ぶ、閉じる", () => {
    // Act
    const noUndo = Object.keys(CONFIRM_QUESTION).filter((kind) => NO_UNDO.has(kind as AdminAction["kind"]));

    // Assert
    expect(noUndo).toEqual(["abort", "syncEnd", "playAgain", "close"]);
  });

  it("確かめて送るときは版番号を付け、ダイアログを閉じて返事を待つ", () => {
    // Arrange
    const { room, alice } = lockedTerminal();
    alice.store.set(atoms.requestAdmin, { kind: "reveal" });

    // Act
    alice.store.set(atoms.admin, { kind: "reveal" });

    // Assert
    expect(alice.sent).toEqual([
      { type: "admin", expectedVersion: room.core.view().version, action: { kind: "reveal" } },
    ]);
    expect(alice.store.get(atoms.confirm)).toBeNull();
    expect(alice.store.get(atoms.adminBusy)).toBe(true);
  });

  it.for<AdminAction>([{ kind: "abort" }, { kind: "end" }])(
    "返事を待っているあいだは、次の操作を送らず、確認ダイアログも開かない: $kind",
    (action) => {
      // Arrange
      const { alice } = lockedTerminal();
      alice.store.set(atoms.admin, { kind: "reveal" });

      // Act
      alice.store.set(atoms.requestAdmin, action);

      // Assert
      expect(alice.sent).toHaveLength(1);
      expect(alice.store.get(atoms.confirm)).toBeNull();
    },
  );

  it("返事を待っているあいだにやめる操作をしても、返事を待つのはやめない", () => {
    // Arrange
    const { alice } = lockedTerminal();
    alice.store.set(atoms.admin, { kind: "abort" });

    // Act
    alice.store.set(atoms.cancelAdmin);

    // Assert
    expect(alice.store.get(atoms.adminBusy)).toBe(true);
  });

  it("ほかのタブの操作で版番号の変わらない局面と受け付けた知らせが届いても、開いている確認ダイアログを閉じない", () => {
    // Arrange: ロビーで確認ダイアログを開いている。ロビーの設定の変更は版番号を変えない
    const room = lobbyRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);
    const otherTab = network.connect(room.alice);
    alice.store.set(atoms.requestAdmin, { kind: "close" });
    otherTab.store.set(atoms.admin, { kind: "updateSettings", settings: { songCount: 5 } });

    // Act
    otherTab.flush();

    // Assert
    expect(alice.store.get(atoms.settings)?.songCount).toBe(5);
    expect(alice.store.get(atoms.confirm)).toEqual({ kind: "close" });
  });

  it("つなぎ直しても局面の版番号が変わっていなければ、開いている確認ダイアログを閉じない", () => {
    // Arrange
    const { alice } = lockedTerminal();
    alice.store.set(atoms.requestAdmin, { kind: "end" });
    alice.drop();

    // Act
    alice.reconnect();

    // Assert
    expect(alice.store.get(atoms.confirm)).toEqual({ kind: "end" });
  });

  it("受け付けた返事が届いたら、返事待ちを終える", () => {
    // Arrange
    const { alice } = lockedTerminal();
    alice.store.set(atoms.admin, { kind: "abort" });

    // Act
    alice.flush();

    // Assert
    expect(alice.store.get(atoms.adminBusy)).toBe(false);
    expect(alice.store.get(atoms.notice)).toBeNull();
    expect(alice.store.get(atoms.phase)).toBe("titleShown");
  });

  it("ほかの人の操作で局面が届いても、それは返事ではない", () => {
    // Arrange
    const { room, network, alice } = lockedTerminal();
    alice.store.set(atoms.admin, { kind: "abort" });

    // Act: ボブが司会者を代わって進めた
    network.send(room.bob, { type: "host.claim", takeover: true });
    network.go(room.bob, { kind: "reveal" });

    // Assert
    expect(alice.store.get(atoms.adminBusy)).toBe(true);
  });

  /**
   * アリスが送った操作より先に、ボブが司会者を代わって局面を進め、アリスがまた司会者に戻った。
   * アリスの操作は古い版で断られる。
   */
  function overtaken() {
    const terminal = lockedTerminal();
    const { network, room } = terminal;
    terminal.alice.store.set(atoms.admin, { kind: "abort" });
    network.send(room.bob, { type: "host.claim", takeover: true });
    network.go(room.bob, { kind: "reveal" });
    network.send(room.alice, { type: "host.claim", takeover: true });
    return terminal;
  }

  it("ほかの人が先に進めて古い版で断られたら、知らせて返事待ちを終える", () => {
    // Arrange
    const { alice } = overtaken();

    // Act
    alice.flush();

    // Assert
    expect(alice.store.get(atoms.notice)?.text).toBe("すでに次の状態に進んでいます");
    expect(alice.store.get(atoms.adminBusy)).toBe(false);
  });

  it("古い版で断られたあとは、次の操作を送れる", () => {
    // Arrange
    const { room, alice } = overtaken();
    alice.flush();

    // Act
    alice.store.set(atoms.requestAdmin, { kind: "undo" });

    // Assert
    expect(alice.sent.at(-1)).toEqual({
      type: "admin",
      expectedVersion: room.core.view().version,
      action: { kind: "undo" },
    });
  });

  it("つなぎ直したら返事は届かないので、つないだ直後の局面で待つのをやめる", () => {
    // Arrange
    const { alice } = lockedTerminal();
    alice.store.set(atoms.admin, { kind: "abort" });
    alice.drop();

    // Act
    alice.reconnect();

    // Assert
    expect(alice.store.get(atoms.adminBusy)).toBe(false);
  });

  it("つながっていないあいだは送らない", () => {
    // Arrange
    const { alice } = lockedTerminal();
    alice.drop();

    // Act
    alice.store.set(atoms.admin, { kind: "abort" });

    // Assert
    expect(alice.sent).toEqual([]);
    expect(alice.store.get(atoms.adminBusy)).toBe(false);
  });

  it("局面が進んだら、開いていた確認ダイアログを閉じる", () => {
    // Arrange
    const { room, network, alice } = lockedTerminal();
    alice.store.set(atoms.requestAdmin, { kind: "reveal" });

    // Act: ボブが司会者を代わって進めた
    network.send(room.bob, { type: "host.claim", takeover: true });
    network.go(room.bob, { kind: "reveal" });

    // Assert
    expect(alice.store.get(atoms.confirm)).toBeNull();
    expect(alice.store.get(atoms.screen)).toBe("roundResult");
  });

  it("確認ダイアログを閉じるあいだも、聞いた操作を出したままにする（閉じる動きの途中で問いが変わらない）", () => {
    // Arrange
    const { alice } = lockedTerminal();
    const before = alice.store.get(atoms.confirmShown);
    alice.store.set(atoms.requestAdmin, { kind: "end" });
    const open = alice.store.get(atoms.confirmShown);

    // Act
    alice.store.set(atoms.cancelAdmin);

    // Assert
    expect(before).toBeNull();
    expect(open).toEqual({ kind: "end" });
    expect(alice.store.get(atoms.confirm)).toBeNull();
    expect(alice.store.get(atoms.confirmShown)).toEqual({ kind: "end" });
  });

  it("確認ダイアログでやめたら、何も送らずに閉じる", () => {
    // Arrange
    const { alice } = lockedTerminal();
    alice.store.set(atoms.requestAdmin, { kind: "end" });

    // Act
    alice.store.set(atoms.cancelAdmin);

    // Assert
    expect(alice.store.get(atoms.confirm)).toBeNull();
    expect(alice.store.get(atoms.adminBusy)).toBe(false);
    expect(alice.sent).toEqual([]);
  });
});

describe("司会者の曲の一覧", () => {
  /** 歌手A を選んで曲を待っているルームに、アリス（司会者）の端末をつなぐ。 */
  function waitingTerminal() {
    const room = startedRoom();
    const network = new FakeNetwork(room);
    return { room, network, alice: network.connect(room.alice) };
  }
  /** 締め切った曲A1 のルームで司会者の操作を1つ進めてから、アリスの端末をつなぐ。 */
  function lockedTerminalAfter(action: AdminAction) {
    const room = lockedRoom();
    room.go(action);
    return { room, alice: new FakeNetwork(room).connect(room.alice) };
  }
  const songA2 = { artistId: artistA.artist.id, songId: "a2" };
  const songB1 = { artistId: artistB.artist.id, songId: "b1" };

  it("歌手をまたいで全部の曲を並べ、開示まで済んだ曲に、ほかの歌手を選んだあとも印を付ける", () => {
    // Arrange: 歌手A の曲A1 を開示してから、歌手B に替える
    const room = revealedRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);

    // Act
    network.go(room.alice, { kind: "changeArtist", artistId: artistB.artist.id });

    // Assert
    const songs = alice.store.get(atoms.setlist);

    expect(songs.map((song) => song.key)).toEqual(
      datasets.flatMap(({ artist, songs: each }) => each.map((song) => `${artist.id}/${song.id}`)),
    );
    expect(songs.filter((song) => song.played).map((song) => song.key)).toEqual(["artist-a/a1"]);
    expect(songs[0]).toMatchObject({ title: artistA.songs[0]!.title, artist: artistA.artist.name });
  });

  it.for([
    { name: "曲を待っている", terminal: waitingTerminal, pickable: true },
    { name: "結果発表", terminal: () => lockedTerminalAfter({ kind: "reveal" }), pickable: true },
    { name: "受付中", terminal: bettingTerminal, pickable: false },
    { name: "締め切ったあと", terminal: lockedTerminal, pickable: false },
  ])("次の曲を選べるのは、曲を待っているあいだと結果発表だけ: $name", ({ terminal, pickable }) => {
    // Act
    const { alice } = terminal();

    // Assert
    expect(alice.store.get(atoms.canPickSong)).toBe(pickable);
  });

  it("設定の曲数を流し終えたら、結果発表でも次の曲は選べない", () => {
    // Arrange
    const room = revealedRoom([], { ...DEFAULT_SETTINGS, songCount: 3 });
    playSong(room, "a2");
    room.go({ kind: "changeArtist", artistId: artistB.artist.id });
    playSong(room, "b1");

    // Act
    const alice = new FakeNetwork(room).connect(room.alice);

    // Assert
    expect(alice.store.get(atoms.stage)).toBe("revealed");
    expect(alice.store.get(atoms.canPickSong)).toBe(false);
    expect(alice.store.get(atoms.moreSongs)).toBe(false);
  });

  it("設定の曲数に達するまでは、受付中でも曲が残っている", () => {
    // Act
    const { alice } = bettingTerminal();

    // Assert
    expect(alice.store.get(atoms.moreSongs)).toBe(true);
  });

  it("いまの歌手の曲は、曲を待っているあいだなら曲名を出す操作を1つ送る", () => {
    // Arrange
    const { room, alice } = waitingTerminal();
    const { version } = room.core.view();

    // Act
    alice.store.set(atoms.playSong, songA2);

    // Assert
    expect(alice.sent).toEqual([
      { type: "admin", expectedVersion: version, action: { kind: "showTitle", songId: "a2" } },
    ]);
  });

  it("いまの歌手の曲は、結果発表からなら次の曲の操作を1つ送る", () => {
    // Arrange
    const room = revealedRoom();
    const alice = new FakeNetwork(room).connect(room.alice);

    // Act
    alice.store.set(atoms.playSong, songA2);
    alice.flush();

    // Assert
    expect(alice.sent.map((message) => message.type === "admin" && message.action)).toEqual([
      { kind: "nextSong", songId: "a2" },
    ]);
    expect(alice.store.get(atoms.snapshot)).toMatchObject({ phase: "titleShown", songId: "a2" });
  });

  it.for([
    { name: "曲を待っている", terminal: waitingTerminal },
    { name: "結果発表", terminal: () => lockedTerminalAfter({ kind: "reveal" }) },
  ])("ほかの歌手の曲は、歌手を変え、受け付けられたら続けて曲名を出す: $name", ({ terminal }) => {
    // Arrange
    const { alice } = terminal();

    // Act: 歌手の切り替えが届いて返事が来ると、曲名を出す操作が続けて出る
    alice.store.set(atoms.playSong, songB1);
    const first = alice.sent.length;
    alice.flush();
    alice.flush();

    // Assert
    expect(first).toBe(1);
    expect(alice.sent.map((message) => message.type === "admin" && message.action)).toEqual([
      { kind: "changeArtist", artistId: "artist-b" },
      { kind: "showTitle", songId: "b1" },
    ]);
    expect(alice.store.get(atoms.snapshot)).toMatchObject({ phase: "titleShown", artistId: "artist-b", songId: "b1" });
    expect(alice.store.get(atoms.adminBusy)).toBe(false);
  });

  /** 送った操作の種類を、送った順に並べる。 */
  function sentKinds(terminal: Terminal) {
    return terminal.sent.map((message) => message.type === "admin" && message.action.kind);
  }
  const toArtistB: AdminAction = { kind: "changeArtist", artistId: artistB.artist.id };

  it("続けて出した曲名を元に戻しても、もう一度は出さない", () => {
    // Arrange
    const { alice } = waitingTerminal();
    alice.store.set(atoms.playSong, songB1);
    alice.flush();
    alice.flush();

    // Act
    alice.store.set(atoms.admin, { kind: "undo" });
    alice.flush();
    alice.flush();

    // Assert
    expect(sentKinds(alice)).toEqual(["changeArtist", "showTitle", "undo"]);
    expect(alice.store.get(atoms.snapshot)).toMatchObject({ phase: "waiting", artistId: "artist-b" });
  });

  it("歌手が変わる前に届いた返事では、曲名を出さない", () => {
    // Arrange
    const { alice } = waitingTerminal();
    alice.store.set(atoms.playSong, songB1);

    // Act: ほかのタブで押した操作の返事が先に届く
    alice.receive(JSON.stringify({ type: "admin.accepted" }));

    // Assert
    expect(sentKinds(alice)).toEqual(["changeArtist"]);
  });

  it("歌手の切り替えが断られたら、曲名は出さず、あとの操作の返事でも出さない", () => {
    // Arrange
    const { room, alice } = waitingTerminal();
    alice.store.set(atoms.playSong, songB1);

    // Act: 断りの返事が届いたあとに、歌手を変える操作が受け付けられる
    alice.receive(JSON.stringify({ type: "admin.rejected", version: room.core.view().version, reason: "stale" }));
    alice.flush();
    alice.flush();

    // Assert
    expect(sentKinds(alice)).toEqual(["changeArtist"]);
    expect(alice.store.get(atoms.snapshot)).toMatchObject({ phase: "waiting", artistId: "artist-b" });
  });

  it("歌手の切り替えの返事を待つあいだに切れたら、つなぎ直しても曲名は出さない", () => {
    // Arrange
    const { alice } = waitingTerminal();
    alice.store.set(atoms.playSong, songB1);
    alice.drop({ reached: 1 });

    // Act
    alice.reconnect();
    alice.store.set(atoms.admin, toArtistB);
    alice.flush();
    alice.flush();

    // Assert
    expect(sentKinds(alice)).toEqual(["changeArtist", "changeArtist"]);
    expect(alice.store.get(atoms.snapshot)).toMatchObject({ phase: "waiting", artistId: "artist-b" });
  });

  it("歌手の切り替えを待つあいだに司会者が代わったら、また司会者になっても曲名は出さない", () => {
    // Arrange: アリスが送ったあと届く前に、ボブが代わって歌手を変え、アリスが司会者に戻る
    const { room, network, alice } = waitingTerminal();
    alice.store.set(atoms.playSong, songB1);
    network.send(room.bob, { type: "host.claim", takeover: true });
    network.go(room.bob, toArtistB);
    network.send(room.alice, { type: "host.claim", takeover: true });
    alice.flush();

    // Act
    alice.store.set(atoms.admin, toArtistB);
    alice.flush();
    alice.flush();

    // Assert
    expect(sentKinds(alice)).toEqual(["changeArtist", "changeArtist"]);
    expect(alice.store.get(atoms.snapshot)).toMatchObject({ phase: "waiting", artistId: "artist-b" });
  });

  it("歌手の切り替えの返事を待っているあいだに選んだ曲は、返事が来ても出さない", () => {
    // Arrange
    const { alice } = waitingTerminal();
    alice.store.set(atoms.admin, toArtistB);

    // Act
    alice.store.set(atoms.playSong, songB1);
    alice.flush();
    alice.flush();

    // Assert
    expect(sentKinds(alice)).toEqual(["changeArtist"]);
    expect(alice.store.get(atoms.snapshot)).toMatchObject({ phase: "waiting", artistId: "artist-b" });
  });

  it("返事を待っているあいだは、曲を選んでも送らない", () => {
    // Arrange
    const { alice } = waitingTerminal();
    alice.store.set(atoms.admin, { kind: "end" });

    // Act
    alice.store.set(atoms.playSong, songB1);
    alice.flush();

    // Assert
    expect(alice.sent).toHaveLength(1);
    expect(alice.store.get(atoms.stage)).toBe("finished");
  });
});

describe("開示の結果", () => {
  it("開示の前は結果を出さない", () => {
    // Arrange
    const room = lockedRoom([["alice", "a:1", "a-summer", 100]]);
    const network = new FakeNetwork(room);

    // Act
    const alice = network.connect(room.alice);

    // Assert
    expect(alice.store.get(atoms.result)).toBeNull();
  });

  it("開示を受けたら、局面に載った正解ワードと賭けから結果を出し、結果の画面にする", () => {
    // Arrange
    const { room, network, alice } = lockedTerminal([["alice", "a:1", "a-summer", 100]]);

    // Act
    network.go(room.alice, { kind: "reveal" });

    // Assert
    expect(alice.store.get(atoms.result)).toEqual({
      answers: ["a-summer", "a-bike"],
      payouts: { t1: 220 },
      deltas: { t1: 120 },
    });
    expect(alice.store.get(atoms.screen)).toBe("roundResult");
  });

  // 曲A1 の盤面は 夏 ×2.2、涙 ×4.2、自転車 ×14 で、正解は夏と自転車。いちばん高いオッズは自転車。
  // 増えた枚数が 1〜299 は small、300〜999 は medium、1000 以上は large。いちばん高いオッズのワードを自チームが当てて増えたら jackpot
  it.for<{ name: string; bets: SeatBet[]; win: { coins: number; paid: number; tier: string } }>([
    { name: "外れ", bets: [["alice", "a:1", "a-tears", 100]], win: { coins: 0, paid: 0, tier: "none" } },
    // 残高に足されるのは、賭けた分を含めた額
    { name: "少し", bets: [["alice", "a:1", "a-summer", 100]], win: { coins: 120, paid: 220, tier: "small" } },
    {
      name: "ちょうど 300",
      bets: [
        ["alice", "a:1", "a-summer", 100],
        ["alice", "a:2", "a-summer", 100],
        ["alice", "a:3", "a-summer", 50],
      ],
      win: { coins: 300, paid: 550, tier: "medium" },
    },
    {
      // 初めのコインは 1500
      name: "ちょうど 1000",
      bets: [
        ["alice", "a:1", "a-summer", 500],
        ["alice", "a:2", "a-summer", 500],
        ["alice", "a:3", "a-tears", 100],
        ["alice", "a:4", "a-tears", 100],
      ],
      win: { coins: 1000, paid: 2200, tier: "large" },
    },
    { name: "大穴", bets: [["alice", "a:1", "a-bike", 10]], win: { coins: 130, paid: 140, tier: "jackpot" } },
    {
      name: "大穴とほかの当たり",
      bets: [
        ["alice", "a:1", "a-summer", 100],
        ["alice", "a:2", "a-bike", 10],
      ],
      win: { coins: 250, paid: 360, tier: "jackpot" },
    },
    {
      name: "大穴を当てても、ほかで失って減った",
      bets: [
        ["alice", "a:1", "a-bike", 10],
        ["alice", "a:2", "a-tears", 500],
      ],
      win: { coins: 0, paid: 140, tier: "none" },
    },
    { name: "ほかのチームの大穴", bets: [["bob", "b:1", "a-bike", 10]], win: { coins: 0, paid: 0, tier: "none" } },
    {
      name: "ほかのチームの大穴と自チームの当たり",
      bets: [
        ["alice", "a:1", "a-summer", 100],
        ["bob", "b:1", "a-bike", 10],
      ],
      win: { coins: 120, paid: 220, tier: "small" },
    },
  ])("増えたコインから演出の段階を決める: $name", ({ bets, win }) => {
    // Arrange
    const { room, network, alice } = lockedTerminal(bets, { ...DEFAULT_SETTINGS, initialCoins: 1500 });

    // Act
    network.go(room.alice, { kind: "reveal" });

    // Assert
    expect(alice.store.get(atoms.myWin)).toEqual(win);
  });
});

describe("ロビー", () => {
  it("チームを変えたら、返事を待たずに自分を新しいチームの欄に出し、届いた局面でもそのまま", () => {
    // Arrange
    const room = lobbyRoom();
    const alice = new FakeNetwork(room).connect(room.alice);

    // Act
    alice.store.set(atoms.updateMember, { teamId: "t3" });
    const before = alice.store.get(atoms.teamMembers("t3")).map((member) => member.id);
    alice.flush();

    // Assert
    expect(before).toEqual([room.alice]);
    expect(alice.store.get(atoms.teamIds)).toEqual(["t1", "t2", "t3"]);
    expect(alice.store.get(atoms.teamMembers("t1"))).toEqual([]);
    expect(alice.store.get(atoms.myTeamId)).toBe("t3");
    expect(alice.store.get(atoms.teamMembers("t3")).map((member) => member.id)).toEqual([room.alice]);
  });

  it("チームを抜けたら、返事を待たずにチームなしの欄に出す", () => {
    // Arrange
    const room = lobbyRoom();
    const alice = new FakeNetwork(room).connect(room.alice);

    // Act
    alice.store.set(atoms.updateMember, { teamId: null });

    // Assert
    expect(alice.store.get(atoms.teamless)).toBe(true);
    expect(alice.store.get(atoms.teamlessMembers).map((member) => member.id)).toEqual([room.alice]);
  });

  it("ニックネームは返事を待たずには変えない（サーバーが整えて番号を付ける）", () => {
    // Arrange
    const room = lobbyRoom();
    const alice = new FakeNetwork(room).connect(room.alice);

    // Act
    alice.store.set(atoms.updateMember, { nickname: "ありす" });

    // Assert
    expect(alice.store.get(atoms.me)).toMatchObject({ nickname: "アリス", teamId: "t1" });
  });

  it("チームを変えたあとにニックネームを変えても、チームは重ねたまま", () => {
    // Arrange
    const room = lobbyRoom();
    const alice = new FakeNetwork(room).connect(room.alice);
    alice.store.set(atoms.updateMember, { teamId: "t2" });

    // Act
    alice.store.set(atoms.updateMember, { nickname: "ありす" });

    // Assert
    expect(alice.store.get(atoms.myTeamId)).toBe("t2");
  });

  it("チームを変えた返事より先にほかの人の局面が届いても、重ねたまま（そのチームにほかの人がいても）", () => {
    // Arrange: ボブのいる t2 へ移る
    const room = lobbyRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);
    alice.store.set(atoms.updateMember, { teamId: "t2" });

    // Act
    network.send(room.bob, { type: "member.update", nickname: "ぼぶ" });

    // Assert
    expect(alice.store.get(atoms.members)?.find((member) => member.id === room.bob)?.nickname).toBe("ぼぶ");
    expect(alice.store.get(atoms.myTeamId)).toBe("t2");
  });

  it("チームを抜けた返事より先にほかの人の局面が届いても、チームなしのまま", () => {
    // Arrange
    const room = lobbyRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);
    alice.store.set(atoms.updateMember, { teamId: null });

    // Act
    network.send(room.bob, { type: "member.update", nickname: "ぼぶ" });

    // Assert
    expect(alice.store.get(atoms.teamless)).toBe(true);
  });

  it("変えたチームが局面に届いたら重ねるのをやめ、同じ参加証のほかのタブで変えたチームを出す", () => {
    // Arrange
    const room = lobbyRoom();
    const network = new FakeNetwork(room);
    const [alice, otherTab] = [network.connect(room.alice), network.connect(room.alice)];
    alice.store.set(atoms.updateMember, { teamId: "t3" });
    alice.flush();

    // Act
    otherTab.store.set(atoms.updateMember, { teamId: "t1" });
    otherTab.flush();

    // Assert
    expect(alice.store.get(atoms.myTeamId)).toBe("t1");
  });

  it("続けて2回変えたチームが両方とも局面に届いたら重ねるのをやめ、ほかのタブで変えたチームを出す", () => {
    // Arrange
    const room = lobbyRoom();
    const network = new FakeNetwork(room);
    const [alice, otherTab] = [network.connect(room.alice), network.connect(room.alice)];
    alice.store.set(atoms.updateMember, { teamId: "t2" });
    alice.store.set(atoms.updateMember, { teamId: "t3" });
    alice.flush();

    // Act
    otherTab.store.set(atoms.updateMember, { teamId: "t1" });
    otherTab.flush();

    // Assert
    expect(alice.store.get(atoms.myTeamId)).toBe("t1");
  });

  it("続けて2回チームを変えたら、1回目の局面が届いても2回目のチームを重ねたまま", () => {
    // Arrange
    const room = lobbyRoom();
    const alice = new FakeNetwork(room).connect(room.alice);
    alice.store.set(atoms.updateMember, { teamId: "t2" });
    alice.store.set(atoms.updateMember, { teamId: "t3" });
    const seen: (string | undefined)[] = [];
    alice.store.sub(atoms.myTeamId, () => {
      seen.push(alice.store.get(atoms.myTeamId));
    });

    // Act
    alice.flush();

    // Assert: 1回目は2回目に替わっただけなので、知らせない
    expect(seen).toEqual([]);
    expect(alice.store.get(atoms.myTeamId)).toBe("t3");
    expect(alice.store.get(atoms.notice)).toBeNull();
  });

  it("チームを変えて元のチームへ選び直したら、その返事より先にほかの人の局面が届いても、間のチームを出さない", () => {
    // Arrange: t1 のアリスが t2 を選んで、すぐ t1 へ戻す
    const room = lobbyRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);
    alice.store.set(atoms.updateMember, { teamId: "t2" });
    alice.store.set(atoms.updateMember, { teamId: "t1" });
    network.send(room.bob, { type: "member.update", nickname: "ぼぶ" });
    const seen: (string | undefined)[] = [];
    alice.store.sub(atoms.myTeamId, () => {
      seen.push(alice.store.get(atoms.myTeamId));
    });

    // Act: アリスの2つの変更が順に届く
    alice.flush();

    // Assert
    expect(seen).toEqual([]);
    expect(alice.store.get(atoms.myTeamId)).toBe("t1");
    expect(alice.store.get(atoms.notice)).toBeNull();
  });

  it("重ねたチームが局面からなくなったら、重ねるのをやめる（同じ名前のチームがまた増えても重ねない）", () => {
    // Arrange: アリスが t3 へ移ろうとする
    const room = lobbyRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);
    alice.store.set(atoms.updateMember, { teamId: "t3" });

    // Act: アリスの変更が届く前に、ボブが司会者を代わって t3 を外し、また増やす
    network.send(room.bob, { type: "host.claim", takeover: true });
    network.go(room.bob, { kind: "removeTeam" });
    network.go(room.bob, { kind: "addTeam" });

    // Assert: 断られたとは知らせない（チームの ID は並び順なので、増やし直した t3 へあとで変わることがある）
    expect(alice.store.get(atoms.teamIds)).toEqual(["t1", "t2", "t3"]);
    expect(alice.store.get(atoms.myTeamId)).toBe("t1");
    expect(alice.store.get(atoms.notice)).toBeNull();
  });

  it("外して増やし直したチームへは、あとで届いた変更でそのまま移る（断られたとは知らせない）", () => {
    // Arrange: アリスの t3 への変更が届く前に、ボブが司会者を代わって t3 を外し、また増やす
    const room = lobbyRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);
    alice.store.set(atoms.updateMember, { teamId: "t3" });
    network.send(room.bob, { type: "host.claim", takeover: true });
    network.go(room.bob, { kind: "removeTeam" });
    network.go(room.bob, { kind: "addTeam" });

    // Act
    alice.flush();

    // Assert
    expect(alice.store.get(atoms.myTeamId)).toBe("t3");
    expect(alice.store.get(atoms.notice)).toBeNull();
  });

  it("続けて変えた後のチームが外されたら、前に変えたチームを重ねる（前の変更はまだ届く）", () => {
    // Arrange: t1 のアリスが t2、t3 と続けて選ぶ
    const room = lobbyRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);
    alice.store.set(atoms.updateMember, { teamId: "t2" });
    alice.store.set(atoms.updateMember, { teamId: "t3" });

    // Act: アリスの変更が届く前に、ボブが司会者を代わって t3 を外す
    network.send(room.bob, { type: "host.claim", takeover: true });
    network.go(room.bob, { kind: "removeTeam" });

    // Assert
    expect(alice.store.get(atoms.teamIds)).toEqual(["t1", "t2"]);
    expect(alice.store.get(atoms.myTeamId)).toBe("t2");
  });

  it("チームの変更が届く前にゲームが始まったら、重ねるのをやめる（ロビーに戻っても重ねない）", () => {
    // Arrange
    const room = lobbyRoom();
    const network = new FakeNetwork(room);
    const bob = network.connect(room.bob);
    bob.store.set(atoms.updateMember, { teamId: "t3" });

    // Act: ボブの変更が届く前に、司会者が開始して、終えて、もう一度遊ぶ（ロビーに戻る）
    network.go(room.alice, { kind: "startGame" });
    network.go(room.alice, { kind: "end" });
    network.go(room.alice, { kind: "playAgain" });

    // Assert
    expect(bob.store.get(atoms.phase)).toBe("lobby");
    expect(bob.store.get(atoms.myTeamId)).toBe("t2");
    expect(bob.store.get(atoms.notice)?.text).toBe("チームを変えられませんでした");
  });

  it("つなぎ直したら、重ねていたチームの変更を捨てる（切れているあいだは送れない）", () => {
    // Arrange
    const room = lobbyRoom();
    const alice = new FakeNetwork(room).connect(room.alice);
    alice.store.set(atoms.updateMember, { teamId: "t2" });
    alice.drop();

    // Act
    alice.reconnect();

    // Assert
    expect(alice.store.get(atoms.myTeamId)).toBe("t1");
  });

  it("局面にないチームへの変更は重ねない（断られる）", () => {
    // Arrange
    const room = lobbyRoom();
    const alice = new FakeNetwork(room).connect(room.alice);

    // Act
    alice.store.set(atoms.updateMember, { teamId: "t9" });

    // Assert
    expect(alice.store.get(atoms.myTeamId)).toBe("t1");
  });

  it("ロビーでないときのチームの変更は重ねず、断られたあとも元のまま", () => {
    // Arrange: 曲の途中ではチームを変えられない
    const { alice } = bettingTerminal();
    alice.store.set(atoms.updateMember, { teamId: "t2" });
    const shown = alice.store.get(atoms.myTeamId);

    // Act
    alice.flush();

    // Assert
    expect(shown).toBe("t1");
    expect(alice.store.get(atoms.myTeamId)).toBe("t1");
  });

  it("名前とチームの変更をルームへ送り、受け付けた局面で自分のチームが変わる", () => {
    // Arrange
    const room = lobbyRoom();
    const alice = new FakeNetwork(room).connect(room.alice);

    // Act
    alice.store.set(atoms.updateMember, { teamId: "t2" });
    alice.flush();

    // Assert
    expect(alice.sent).toEqual([{ type: "member.update", teamId: "t2" }]);
    expect(alice.store.get(atoms.me)).toMatchObject({ id: room.alice, teamId: "t2" });
  });

  it("メンバーが変わっても、チームの並びは同じものを返す", () => {
    // Arrange
    const room = lobbyRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);
    const before = alice.store.get(atoms.teamIds);

    // Act
    network.send(room.bob, { type: "member.update", teamId: "t3" });

    // Assert
    expect(alice.store.get(atoms.teamIds)).toBe(before);
  });

  it("ニックネームを変えても、自チームの ID は同じものを返す", () => {
    // Arrange
    const room = lobbyRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);
    const before = alice.store.get(atoms.myTeamId);

    // Act
    network.send(room.alice, { type: "member.update", nickname: "ありす" });

    // Assert
    expect(alice.store.get(atoms.me)?.nickname).toBe("ありす");
    expect(alice.store.get(atoms.myTeamId)).toBe(before);
  });

  it("メンバーがいれば、開始できる（メンバーがいないとは言わない）", () => {
    // Arrange
    const room = lobbyRoom();
    const network = new FakeNetwork(room);

    // Act
    const { store } = network.connect(room.alice);

    // Assert
    expect(store.get(atoms.noMembers)).toBe(false);
  });

  it("チームに入っていない人だけなら、開始できない", () => {
    // Arrange
    const room = createRoom();
    const mc = joinAs(room.core, "司会", null);

    // Act
    const { store } = new FakeNetwork(room).connect(mc);

    // Assert
    expect(store.get(atoms.noMembers)).toBe(true);
  });

  it("メンバーが1人もいないルームと、局面が届く前は、メンバーがいない", () => {
    // Arrange: だれも参加していないルームを、参加証を確かめない FakeNetwork で見る
    const room = createRoom();
    const network = new FakeNetwork(room);

    // Act
    const watcher = network.connect("nobody");
    const before = new Terminal(network, "nobody");

    // Assert
    expect(watcher.store.get(atoms.members)).toEqual([]);
    expect(watcher.store.get(atoms.noMembers)).toBe(true);
    expect(before.store.get(atoms.noMembers)).toBe(true);
  });

  it("チームが増えたら、チームの並びが変わる（前の並びを読んだあとでも）", () => {
    // Arrange
    const room = lobbyRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);
    alice.store.get(atoms.teamIds);

    // Act
    network.go(room.alice, { kind: "addTeam" });

    // Assert
    expect(alice.store.get(atoms.teamIds)).toEqual(["t1", "t2", "t3", "t4"]);
  });
});

describe("上の帯", () => {
  it.for([
    {
      name: "最初の曲の受付中は 1",
      moves: (room: ReturnType<typeof startedRoom>) => playSongUntil(room, "betting"),
      round: 1,
    },
    {
      name: "最初の曲を締め切ったあとも 1",
      moves: (room: ReturnType<typeof startedRoom>) => playSongUntil(room, "locked"),
      round: 1,
    },
    {
      name: "最初の曲の開示のあとも 1",
      moves: (room: ReturnType<typeof startedRoom>) => playSongUntil(room, "revealed"),
      round: 1,
    },
    {
      name: "次の曲名を出したら 2",
      moves: (room: ReturnType<typeof startedRoom>) => {
        playSongUntil(room, "revealed");
        room.go({ kind: "nextSong", songId: "a2" });
      },
      round: 2,
    },
    {
      name: "次の曲名を取り消して待機に戻っても 2",
      moves: (room: ReturnType<typeof startedRoom>) => {
        playSongUntil(room, "revealed");
        room.go({ kind: "nextSong", songId: "a2" });
        room.go({ kind: "undo" });
      },
      round: 2,
    },
    {
      name: "1曲で終えたら 1",
      moves: (room: ReturnType<typeof startedRoom>) => {
        playSongUntil(room, "revealed");
        room.go({ kind: "end" });
      },
      round: 1,
    },
  ])("ラウンドの番号は開示した曲数といまの曲から出す: $name", ({ moves, round }) => {
    // Arrange
    const room = startedRoom();
    moves(room);

    // Act
    const { store } = new FakeNetwork(room).connect(room.alice);

    // Assert
    expect(store.get(atoms.round)).toBe(round);
  });

  it.for<{ name: string; after: (room: ReturnType<typeof startedRoom>) => void; phase: string }>([
    { name: "最後の曲の開示のあと", after: asIs, phase: "revealed" },
    {
      // 待機は次の曲を数えるが、曲数を超えない
      name: "最終結果を取り消して待機に戻った",
      after: (room) => {
        room.go({ kind: "final" });
        room.go({ kind: "undo" });
      },
      phase: "waiting",
    },
  ])("設定の曲数を流し終えたら、ラウンドの番号は曲数で止まる（本物のデータセット）: $name", ({ after, phase }) => {
    // Arrange: 歌手を替えながら、設定の曲数だけ流す（歌手ごとの曲数はデータで変わる）
    const sets = sampleDatasets();
    const songs = sets
      .flatMap((set) => set.songs.map((song) => ({ artistId: set.artist.id, songId: song.id })))
      .slice(0, DEFAULT_SETTINGS.songCount);
    const room = startedRoom(DEFAULT_SETTINGS, songs[0]!.artistId, sets);
    for (const { artistId, songId } of songs) {
      room.go({ kind: "changeArtist", artistId });
      playSong(room, songId);
    }
    after(room);

    // Act
    const { store } = new FakeNetwork(room).connect(room.alice);

    // Assert
    expect(store.get(atoms.phase)).toBe(phase);
    expect(store.get(atoms.round)).toBe(DEFAULT_SETTINGS.songCount);
  });

  it("曲数は設定の曲数。局面が届く前は undefined", () => {
    // Arrange
    const room = lobbyRoom({ ...DEFAULT_SETTINGS, songCount: 15 });
    const network = new FakeNetwork(room);

    // Act
    const alice = network.connect(room.alice);
    const before = new Terminal(network, room.alice);

    // Assert
    expect(alice.store.get(atoms.songCount)).toBe(15);
    expect(before.store.get(atoms.songCount)).toBeUndefined();
  });

  it("順位表はメンバーのいるチームだけを残高の順に載せ、チームの色は全チームの並び順の番号", () => {
    // Arrange: チーム3 はメンバーがいないので載らないが、チーム4 の色は4番目のまま
    const room = lobbyRoom();
    room.go({ kind: "addTeam" });
    const carol = joinAs(room.core, "キャロル", "t4");
    room.go({ kind: "startGame" });
    room.go({ kind: "changeArtist", artistId: "artist-a" });
    playSong(room, "a1", [
      // 当たり: 500 + 7000
      [carol, "c:1", "a-bike", 500],
      // 外れ
      [room.bob, "b:1", "a-tears", 500],
    ]);

    // Act
    const { store } = new FakeNetwork(room).connect(room.alice);

    // Assert
    expect(store.get(atoms.ranking).map(({ team, rank, color }) => [team.id, rank, color])).toEqual([
      ["t4", 1, 3],
      ["t1", 2, 0],
      ["t2", 3, 1],
    ]);
  });
});

/** 最初の曲（曲A1）を `until` の局面まで進める。 */
function playSongUntil(room: ReturnType<typeof startedRoom>, until: "betting" | "locked" | "revealed") {
  room.go({ kind: "showTitle", songId: "a1" });
  room.go({ kind: "betStart" });
  if (until === "betting") return;
  room.clock.now = room.core.alarmAt()!;
  room.core.deadline();
  if (until === "locked") return;
  room.go({ kind: "reveal" });
}

describe("残り時間", () => {
  /**
   * BETスタートした曲A1（制限時間は 20秒にする。ルームの時計は締切の 20秒前）に、端末の時計を `ticker` にしたアリスの端末をつなぐ。
   * `ticker` の時刻はルームの時計とずらしてある（ずれはつないだときに測る）。
   */
  function timedTerminal(ticker = new FakeTicker(5000)) {
    const room = bettingRoom({ ...DEFAULT_SETTINGS, betSeconds: 20 });
    const alice = new Terminal(new FakeNetwork(room), room.alice);
    alice.store.set(atoms.clock, ticker);
    alice.reconnect();
    return { room, ticker, alice };
  }

  /** 残り時間を読む画面（購読）。変わるたびに値を残す。 */
  function watch(terminal: Terminal) {
    const seen: (number | null)[] = [];
    const stop = terminal.store.sub(atoms.remaining, () => {
      seen.push(terminal.store.get(atoms.remaining));
    });
    return { seen, stop };
  }

  it.for([
    { name: "端末の時計がサーバーより遅れている", start: 5000 },
    { name: "端末の時計がサーバーより進んでいる", start: 50_000_000 },
  ])("つないだときは、サーバーの時計で締切までの秒（$name）", ({ start }) => {
    // Arrange
    const ticker = new FakeTicker(start);

    // Act
    const { alice } = timedTerminal(ticker);

    // Assert
    expect(alice.store.get(atoms.remaining)).toBe(20);
  });

  it.for([
    { elapsed: 199, seconds: 20 },
    { elapsed: 800, seconds: 20 },
    { elapsed: 999, seconds: 20 },
    { elapsed: 1000, seconds: 19 },
    { elapsed: 19_800, seconds: 1 },
    { elapsed: 20_000, seconds: 0 },
    { elapsed: 25_000, seconds: 0 },
  ])(
    "読んでいるあいだは 0.2秒ごとに数え直し、残りを切り上げた秒にする（0 より下げない）: $elapsed ms → $seconds 秒",
    ({ elapsed, seconds }) => {
      // Arrange
      const { ticker, alice } = timedTerminal();
      watch(alice);

      // Act
      ticker.advance(elapsed);

      // Assert
      expect(alice.store.get(atoms.remaining)).toBe(seconds);
    },
  );

  it("締め切ったか（timeUp）は、残りの秒が 0 になったときに変わる", () => {
    // Arrange
    const { ticker, alice } = timedTerminal();
    watch(alice);

    // Act
    ticker.advance(19_999);
    const before = alice.store.get(atoms.timeUp);
    ticker.advance(1);

    // Assert
    expect([before, alice.store.get(atoms.timeUp)]).toEqual([false, true]);
  });

  it("秒が変わったときだけ変わる", () => {
    // Arrange
    const { ticker, alice } = timedTerminal();
    const { seen } = watch(alice);

    // Act
    ticker.advance(3000);

    // Assert
    expect(seen).toEqual([19, 18, 17]);
  });

  it("読む画面がなければ時計を刻まず、読み始めたら刻み、読むのをやめたら止める", () => {
    // Arrange
    const { ticker, alice } = timedTerminal();
    const before = ticker.running;

    // Act
    const { stop } = watch(alice);
    const reading = ticker.running;
    stop();

    // Assert
    expect(before).toBe(0);
    expect(reading).toBe(1);
    expect(ticker.running).toBe(0);
  });

  it("読むのをやめていたあいだに時間がたっても、また読むときは時計を読み直す", () => {
    // Arrange: 読んでいた画面を閉じ、5秒たった
    const { ticker, alice } = timedTerminal();
    watch(alice).stop();
    ticker.advance(5000);

    // Act
    const seconds = alice.store.get(atoms.remaining);

    // Assert
    expect(seconds).toBe(15);
  });

  it("締切時刻のない局面では null", () => {
    // Arrange
    const room = lobbyRoom();

    // Act
    const { store } = new FakeNetwork(room).connect(room.alice);

    // Assert
    expect(store.get(atoms.remaining)).toBeNull();
  });

  it("締切時刻を過ぎたかは、端末の時計（atoms.clock）とずれで比べる", () => {
    // Arrange: 端末の時計で締切時刻ちょうどになった（ルームはまだ締めていない）
    const { ticker, alice } = timedTerminal();
    ticker.advance(20_000);

    // Act
    const placed = alice.store.set(atoms.placeBet, "a-summer");

    // Assert
    expect(placed).toBeNull();
    expect(alice.sent).toEqual([]);
  });

  it("締切時刻の 1ms 前なら、端末の時計で置ける", () => {
    // Arrange
    const { ticker, alice } = timedTerminal();
    ticker.advance(19_999);

    // Act
    const placed = alice.store.set(atoms.placeBet, "a-summer");

    // Assert
    expect(placed).not.toBeNull();
  });
});

describe("盤面", () => {
  it("同じ曲のまま受付が締め切られても、同じ盤面を返す（描き直さない）", () => {
    // Arrange
    const { network, alice } = bettingTerminal();
    const before = alice.store.get(atoms.board);

    // Act
    network.alarm();

    // Assert
    expect(alice.store.get(atoms.phase)).toBe("locked");
    expect(alice.store.get(atoms.board)).toBe(before);
  });

  it("ほかのチームの賭けだけが届いたときは、同じ盤面を返す（描き直さない）", () => {
    // Arrange
    const { room, network, alice } = bettingTerminal();
    const before = alice.store.get(atoms.board);

    // Act
    network.send(room.bob, place("b:1", "a-tears", 10));

    // Assert
    expect(alice.store.get(atoms.cardStack("a-tears"))).toHaveLength(1);
    expect(alice.store.get(atoms.board)).toBe(before);
  });

  it("次の曲に進んだら、その曲の盤面にする（曲A2 は board がないのでワード表全体）", () => {
    // Arrange: 曲A1 の盤面を描いたあと
    const room = revealedRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);
    alice.store.get(atoms.board);

    // Act
    network.go(room.alice, { kind: "nextSong", songId: "a2" });

    // Assert
    expect(alice.store.get(atoms.board).map((word) => word.id)).toEqual(["a-summer", "a-tears", "a-bike", "a-sky"]);
  });
});

describe("開示の演出", () => {
  /** 開示を受けたアリスの端末。 */
  function revealedLive() {
    const terminal = lockedTerminal();
    terminal.network.go(terminal.room.alice, { kind: "reveal" });
    return terminal;
  }

  it("その曲の開示を受けたときに始める", () => {
    // Arrange
    const { room, network, alice } = lockedTerminal();

    // Act
    network.go(room.alice, { kind: "reveal" });

    // Assert
    expect(alice.store.get(atoms.fanfare)).toBe(true);
  });

  it("読み込み直しで開示の局面から入ったときは出さない", () => {
    // Arrange
    const room = revealedRoom();

    // Act
    const alice = new FakeNetwork(room).connect(room.alice);

    // Assert
    expect(alice.store.get(atoms.fanfare)).toBe(false);
  });

  it("結果の画面のあいだにつなぎ直しても止めない", () => {
    // Arrange
    const { alice } = revealedLive();
    alice.drop();

    // Act
    alice.reconnect();

    // Assert
    expect(alice.store.get(atoms.fanfare)).toBe(true);
  });

  it("結果の画面で切れ、つなぎ直したら次の曲の開示まで進んでいたときは、その曲の演出を出す", () => {
    // Arrange
    const { room, network, alice } = revealedLive();
    alice.drop();
    network.go(room.alice, { kind: "nextSong", songId: "a2" });
    network.go(room.alice, { kind: "betStart" });
    network.alarm();
    network.go(room.alice, { kind: "reveal" });

    // Act
    alice.reconnect();

    // Assert
    expect(alice.store.get(atoms.round)).toBe(2);
    expect(alice.store.get(atoms.fanfare)).toBe(true);
  });

  it("最終結果の画面で切れ、つなぎ直したらもう一度遊ぶの1曲目の開示まで進んでいたときは、その曲の演出を出す", () => {
    // Arrange: 切れる前の最終結果も、つなぎ直したあとの開示も、流した曲の数は1
    const room = revealedRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);
    network.go(room.alice, { kind: "end" });
    alice.drop();
    for (const action of [
      { kind: "playAgain" },
      { kind: "startGame" },
      { kind: "changeArtist", artistId: "artist-a" },
      { kind: "showTitle", songId: "a1" },
      { kind: "betStart" },
    ] as const) {
      network.go(room.alice, action);
    }
    network.alarm();
    network.go(room.alice, { kind: "reveal" });

    // Act
    alice.reconnect();

    // Assert
    expect(alice.store.get(atoms.played)).toBe(1);
    expect(alice.store.get(atoms.fanfare)).toBe(true);
  });

  it("開示から入ったデモでは出さない", () => {
    // Arrange
    const { room, network, alice } = revealedLive();

    // Act
    network.go(room.alice, { kind: "demoStart" });

    // Assert
    expect(alice.store.get(atoms.fanfare)).toBe(false);
  });

  it("開示から入ったデモから戻っても繰り返さない", () => {
    // Arrange
    const { room, network, alice } = revealedLive();
    network.go(room.alice, { kind: "demoStart" });

    // Act
    network.go(room.alice, { kind: "demoEnd" });

    // Assert
    expect(alice.store.get(atoms.fanfare)).toBe(false);
  });

  it("次の曲名を出したら下ろす", () => {
    // Arrange
    const { room, network, alice } = revealedLive();

    // Act
    network.go(room.alice, { kind: "nextSong", songId: "a2" });

    // Assert
    expect(alice.store.get(atoms.fanfare)).toBe(false);
  });
});

describe("最終結果の演出", () => {
  /** 開示を受けてから、終了して最終結果に進んだアリスの端末。 */
  function finishedLive() {
    const room = revealedRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);
    network.go(room.alice, { kind: "end" });
    return { room, network, alice };
  }

  it("最終結果に進んだのを受けたときに出す", () => {
    // Arrange
    const room = revealedRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);

    // Act
    network.go(room.alice, { kind: "end" });

    // Assert
    expect(alice.store.get(atoms.finale)).toBe(true);
  });

  it("最終結果に進む前は、開示を受けても出さない", () => {
    // Arrange
    const { room, network, alice } = lockedTerminal();

    // Act
    network.go(room.alice, { kind: "reveal" });

    // Assert
    expect(alice.store.get(atoms.finale)).toBe(false);
  });

  it("最終結果に進んで出したあと、つなぎ直して最終結果をもう一度受けても下ろさない", () => {
    // Arrange
    const { alice } = finishedLive();
    alice.drop();

    // Act
    alice.reconnect();

    // Assert
    expect(alice.store.get(atoms.finale)).toBe(true);
  });

  it("最終結果から入った端末は、つなぎ直して最終結果をもう一度受けても出さない", () => {
    // Arrange
    const room = revealedRoom();
    room.go({ kind: "end" });
    const alice = new FakeNetwork(room).connect(room.alice);
    alice.drop();

    // Act
    alice.reconnect();

    // Assert
    expect(alice.store.get(atoms.finale)).toBe(false);
  });

  it("読み込み直しで最終結果から入ったときは出さない", () => {
    // Arrange
    const room = revealedRoom();
    room.go({ kind: "end" });

    // Act
    const alice = new FakeNetwork(room).connect(room.alice);

    // Assert
    expect(alice.store.get(atoms.finale)).toBe(false);
  });

  it("ルームを閉じても出したまま（出し直さない）", () => {
    // Arrange
    const { room, network, alice } = finishedLive();

    // Act
    network.go(room.alice, { kind: "close" });

    // Assert
    expect(alice.store.get(atoms.phase)).toBe("closed");
    expect(alice.store.get(atoms.finale)).toBe(true);
  });

  it("取り消しで最終結果を離れたら（待機に戻る）下ろす", () => {
    // Arrange
    const { room, network, alice } = finishedLive();

    // Act
    network.go(room.alice, { kind: "undo" });

    // Assert
    expect(alice.store.get(atoms.phase)).toBe("waiting");
    expect(alice.store.get(atoms.finale)).toBe(false);
  });
});

describe("最終結果の最高配当", () => {
  /** `bets` を置いて曲A1 を開示し、終了して最終結果に進んだルームの、アリスの端末。 */
  function finished(bets: readonly SeatBet[]) {
    const room = revealedRoom(bets);
    room.go({ kind: "end" });
    return new FakeNetwork(room).connect(room.alice);
  }

  it("1チームだけが当てたら、ワードの文字、オッズ、そのチームを出す", () => {
    // Arrange
    const alice = finished([
      ["alice", "a:1", "a-bike", 10],
      ["bob", "b:1", "a-summer", 100],
    ]);

    // Act
    const hits = alice.store.get(atoms.bestHits);

    // Assert
    expect(hits).toEqual([{ wordId: "a-bike", text: "自転車", odds: 14, teams: ["チーム1"] }]);
  });

  it("2チームが同じワードで同点なら、1つのワードに両方のチームをチームの並び順で出す", () => {
    // Arrange: ボブ（チーム2）が先に置いた
    const alice = finished([
      ["bob", "b:1", "a-bike", 10],
      ["alice", "a:1", "a-bike", 50],
    ]);

    // Act
    const hits = alice.store.get(atoms.bestHits);

    // Assert
    expect(hits).toEqual([{ wordId: "a-bike", text: "自転車", odds: 14, teams: ["チーム1", "チーム2"] }]);
  });

  it("同じオッズの別のワードで同点なら、ワードごとに分けて出す", () => {
    // Arrange: 歌手T の曲T1 で、アリスが海（5倍）、ボブが月（5倍）を当てた
    const room = startedRoom({ ...DEFAULT_SETTINGS, songCount: 5 }, "artist-tie", [...datasets, artistTie]);
    playSong(room, "tie1", [
      [room.alice, "a:1", "t-sea", 10],
      [room.bob, "b:1", "t-moon", 10],
    ]);
    room.go({ kind: "end" });
    const alice = new FakeNetwork(room).connect(room.alice);

    // Act
    const hits = alice.store.get(atoms.bestHits);

    // Assert
    expect(hits).toEqual([
      { wordId: "t-moon", text: "月", odds: 5, teams: ["チーム2"] },
      { wordId: "t-sea", text: "海", odds: 5, teams: ["チーム1"] },
    ]);
  });

  it("最終結果の前と、当たりのない最終結果では空", () => {
    // Arrange
    const room = revealedRoom([["alice", "a:1", "a-bike", 10]]);
    const before = new FakeNetwork(room).connect(room.alice).store.get(atoms.bestHits);
    const missed = finished([["alice", "a:1", "a-tears", 10]]);

    // Act
    const hits = missed.store.get(atoms.bestHits);

    // Assert
    expect(before).toEqual([]);
    expect(hits).toEqual([]);
  });

  it("データセットがまだ届いていなければ、ワードの文字の代わりに ID を出す", () => {
    // Arrange: 局面だけが届いた端末
    const room = revealedRoom([["alice", "a:1", "a-bike", 10]]);
    room.go({ kind: "end" });
    const alice = new Terminal(new FakeNetwork(room), room.alice);

    // Act
    alice.receive(JSON.stringify(room.core.snapshot()));

    // Assert
    expect(alice.store.get(atoms.bestHits)).toEqual([
      { wordId: "a-bike", text: "a-bike", odds: 14, teams: ["チーム1"] },
    ]);
  });
});

describe("最終結果", () => {
  it("最終結果に進んだら、1ラウンド最大獲得を出す（自転車 10 × 14 = 140、差し引き 130）", () => {
    // Arrange
    const room = revealedRoom([["alice", "a:1", "a-bike", 10]]);
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);

    // Act
    network.go(room.alice, { kind: "end" });

    // Assert
    expect(alice.store.get(atoms.final)?.bestRound).toEqual({ teamId: "t1", delta: 130, round: 1 });
  });

  it("最終結果の前は null、局面が届く前は undefined", () => {
    // Arrange
    const room = revealedRoom([["alice", "a:1", "a-bike", 10]]);
    const network = new FakeNetwork(room);

    // Act
    const alice = network.connect(room.alice);
    const before = new Terminal(network, room.alice);

    // Assert
    expect(alice.store.get(atoms.final)).toBeNull();
    expect(before.store.get(atoms.final)).toBeUndefined();
  });
});

describe("返事待ちの列（trackPending）", () => {
  const placing = { kind: "place", opId: "p1", wordId: "a-summer", amount: 10 } as const;
  const undoing = { kind: "undo", opId: "u1", target: "p0" } as const;

  it.for([
    { name: "送ったら後ろに足す", before: [placing], event: { type: "sent", op: undoing }, after: [placing, undoing] },
    {
      name: "返事が届いたら、その操作だけを外す",
      before: [placing, undoing],
      event: { type: "settled", opId: "p1" },
      after: [undoing],
    },
    { name: "つなぎ直したら空にする", before: [placing, undoing], event: { type: "lost" }, after: [] },
  ] as const)("$name", ({ before, event, after }) => {
    // Act
    const next = trackPending(before, event);

    // Assert
    expect(next).toEqual(after);
  });

  it("列にない操作の返事では、列を変えない（同じものを返す）", () => {
    // Arrange
    const before = [placing];

    // Act
    const next = trackPending(before, { type: "settled", opId: "other" });

    // Assert
    expect(next).toBe(before);
  });
});

describe("司会者の操作の流れ（adminFlow）", () => {
  const reveal: AdminAction = { kind: "reveal" };
  const addTeam: AdminAction = { kind: "addTeam" };
  const idle = { status: "idle" } as const;
  const confirming = { status: "confirming", action: reveal } as const;
  const sending = { status: "sending", action: addTeam, removing: null } as const;

  it.for([
    {
      name: "待っていなければ、確認ダイアログで聞く",
      before: idle,
      event: { type: "ask", action: reveal },
      after: confirming,
    },
    {
      name: "聞いているときに別の操作を聞いたら、そちらを聞く",
      before: confirming,
      event: { type: "ask", action: addTeam },
      after: { status: "confirming", action: addTeam },
    },
    {
      name: "待っていなければ、送って返事を待つ",
      before: idle,
      event: { type: "send", action: addTeam, removing: null },
      after: sending,
    },
    {
      name: "確認ダイアログで「はい」を押したら、送って返事を待つ",
      before: confirming,
      event: { type: "send", action: reveal, removing: null },
      after: { status: "sending", action: reveal, removing: null },
    },
    { name: "聞いているときにやめたら閉じる", before: confirming, event: { type: "cancel" }, after: idle },
    { name: "返事が届いたら待つのを終える", before: sending, event: { type: "settled" }, after: idle },
  ] as const)("$name", ({ before, event, after }) => {
    // Act
    const next = adminFlow(before, event);

    // Assert
    expect(next).toEqual(after);
  });

  it.for([
    { name: "返事を待っているあいだは聞かない", before: sending, event: { type: "ask", action: reveal } },
    {
      name: "返事を待っているあいだは送らない",
      before: sending,
      event: { type: "send", action: reveal, removing: null },
    },
    { name: "返事を待っているあいだにやめても、待つのはやめない", before: sending, event: { type: "cancel" } },
    { name: "何もしていなければ、やめても何も変えない", before: idle, event: { type: "cancel" } },
    { name: "何もしていなければ、返事が届いても何も変えない", before: idle, event: { type: "settled" } },
    {
      name: "聞いているあいだの返事（ほかのタブの分）では、ダイアログを閉じない",
      before: confirming,
      event: { type: "settled" },
    },
  ] as const)("$name（同じものを返す）", ({ before, event }) => {
    // Act
    const next = adminFlow(before, event);

    // Assert
    expect(next).toBe(before);
  });
});

describe("司会者モードのオン・オフの流れ（hostFlow）", () => {
  const idle = { status: "idle" } as const;
  const claiming = { status: "sending", on: true } as const;
  const releasing = { status: "sending", on: false } as const;
  const asking = { status: "asking" } as const;

  it.for([
    { name: "オンを送ったら、オンを見せて待つ", before: idle, event: { type: "send", on: true }, after: claiming },
    {
      name: "待っているあいだにオフを送ったら、オフを待つ",
      before: claiming,
      event: { type: "send", on: false },
      after: releasing,
    },
    {
      name: "聞いているあいだに代わるを送ったら、オンを待つ",
      before: asking,
      event: { type: "send", on: true },
      after: claiming,
    },
    {
      name: "オンを待っているときに host.busy が届いたら、代わるかを聞く",
      before: claiming,
      event: { type: "busy" },
      after: asking,
    },
    {
      name: "オフを待っているときの host.busy は、待つのを終えるだけ",
      before: releasing,
      event: { type: "busy" },
      after: idle,
    },
    {
      name: "オンを待っていて自分に代わったら終える",
      before: claiming,
      event: { type: "moved", mine: true },
      after: idle,
    },
    {
      name: "オフを待っていてほかへ代わったら終える",
      before: releasing,
      event: { type: "moved", mine: false },
      after: idle,
    },
    {
      name: "聞いているあいだに司会者が代わったら、聞くのをやめる",
      before: asking,
      event: { type: "moved", mine: false },
      after: idle,
    },
    { name: "聞いているときにやめたら閉じる", before: asking, event: { type: "cancel" }, after: idle },
    { name: "つなぎ直したら、待つのも聞くのもやめる", before: asking, event: { type: "lost" }, after: idle },
  ] as const)("$name", ({ before, event, after }) => {
    // Act
    const next = hostFlow(before, event);

    // Assert
    expect(next).toEqual(after);
  });

  it.for([
    { name: "ほかのタブで送った分の host.busy では聞かない", before: idle, event: { type: "busy" } },
    { name: "聞いているあいだのほかのタブの host.busy では、何も変えない", before: asking, event: { type: "busy" } },
    { name: "オンを待っていてほかへ代わっても、まだ待つ", before: claiming, event: { type: "moved", mine: false } },
    { name: "オフを待っていて自分に代わっても、まだ待つ", before: releasing, event: { type: "moved", mine: true } },
    { name: "待っているときにやめても、待つのはやめない", before: claiming, event: { type: "cancel" } },
  ] as const)("$name（同じものを返す）", ({ before, event }) => {
    // Act
    const next = hostFlow(before, event);

    // Assert
    expect(next).toBe(before);
  });
});

describe("順位の自チームと1位", () => {
  /** 曲A1 でボブ（チーム2）だけが当てて開示したルーム。 */
  function bobWon() {
    const room = revealedRoom([["bob", "b:1", "a-bike", 100]]);
    return { room, network: new FakeNetwork(room) };
  }

  it("順位表の自チームの行に印を付け、自チームの行と1位のチームを出す", () => {
    // Arrange
    const { room, network } = bobWon();

    // Act
    const { store } = network.connect(room.alice);

    // Assert
    expect(store.get(atoms.ranking).map(({ team, mine }) => [team.id, mine])).toEqual([
      ["t2", false],
      ["t1", true],
    ]);
    expect(store.get(atoms.myStanding)).toMatchObject({ team: { id: "t1" }, rank: 2, color: 0, mine: true });
    expect(store.get(atoms.winners).map(({ team }) => team.id)).toEqual(["t2"]);
  });

  it("同点なら1位のチームはみな出す", () => {
    // Arrange: だれも賭けずに開示した（どちらも同じ残高）
    const room = revealedRoom();

    // Act
    const { store } = new FakeNetwork(room).connect(room.alice);

    // Assert
    expect(store.get(atoms.winners).map(({ team }) => team.id)).toEqual(["t1", "t2"]);
  });

  it("メンバーにいない端末では、自チームの行も色もない", () => {
    // Arrange
    const { network } = bobWon();

    // Act
    const { store } = network.connect("nobody");

    // Assert
    expect(store.get(atoms.ranking).some(({ mine }) => mine)).toBe(false);
    expect(store.get(atoms.myStanding)).toBeNull();
    expect(store.get(atoms.myColor)).toBeUndefined();
  });

  it("自チームの色は、全チームの並び順の番号", () => {
    // Arrange
    const { room, network } = bobWon();

    // Act
    const { store } = network.connect(room.bob);

    // Assert
    expect(store.get(atoms.myColor)).toBe(1);
  });

  it("自チームの色は、最初のチーム（番号 0）でも出す", () => {
    // Arrange
    const { room, network } = bobWon();

    // Act
    const { store } = network.connect(room.alice);

    // Assert
    expect(store.get(atoms.myColor)).toBe(0);
  });
});

describe("ロビーのチームのメンバー（teamMembers）", () => {
  it("そのチームのメンバーだけを、参加した順に出す", () => {
    // Arrange
    const room = lobbyRoom();
    const carol = joinAs(room.core, "キャロル", "t1");

    // Act
    const { store } = new FakeNetwork(room).connect(room.alice);

    // Assert
    expect(store.get(atoms.teamMembers("t1")).map((member) => member.id)).toEqual([room.alice, carol]);
    expect(store.get(atoms.teamMembers("t2")).map((member) => member.id)).toEqual([room.bob]);
    expect(store.get(atoms.teamMembers("t3"))).toEqual([]);
  });

  it("メンバーがチームを替えたら、両方のチームの欄が変わる", () => {
    // Arrange
    const room = lobbyRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);

    // Act
    network.send(room.bob, { type: "member.update", teamId: "t1" });

    // Assert
    expect(alice.store.get(atoms.teamMembers("t1")).map((member) => member.id)).toEqual([room.alice, room.bob]);
    expect(alice.store.get(atoms.teamMembers("t2"))).toEqual([]);
  });

  it("局面が届く前は空", () => {
    // Arrange
    const room = lobbyRoom();

    // Act
    const { store } = new Terminal(new FakeNetwork(room), room.alice);

    // Assert
    expect(store.get(atoms.teamMembers("t1"))).toEqual([]);
  });
});

describe("開示したカード（hitWords、cardOrder）", () => {
  /** 歌手T の曲T1（盤面はワード表全体の 月、海、空、雨。正解は 空、海、月 の順に開く）を開示した、アリスの端末。 */
  function revealedTie() {
    const room = startedRoom({ ...DEFAULT_SETTINGS, songCount: 5 }, "artist-tie", [...datasets, artistTie]);
    playSong(room, "tie1");
    return new FakeNetwork(room).connect(room.alice);
  }

  it("当たったワードは盤面の並びで出し、カードは正解の並びの順に開く（外れは -1）", () => {
    // Act
    const { store } = revealedTie();

    // Assert
    expect(store.get(atoms.hitWords).map((word) => word.id)).toEqual(["t-moon", "t-sea", "t-sky"]);
    expect(["t-moon", "t-sea", "t-sky", "t-rain"].map((id) => store.get(atoms.cardOrder(id)))).toEqual([2, 1, 0, -1]);
  });

  it("開示の前は、当たったワードはなく、カードの順番もない", () => {
    // Act
    const { alice } = bettingTerminal();

    // Assert
    expect(alice.store.get(atoms.hitWords)).toEqual([]);
    expect(alice.store.get(atoms.cardOrder("a-summer"))).toBeUndefined();
  });
});

describe("カードの山（cardPile）", () => {
  it("置いたチップを積み、合計を出し、自チームの次のチップが積まれる場所に目印を置く", () => {
    // Arrange
    const { alice } = bettingTerminal();

    // Act
    alice.store.set(atoms.placeBet, "a-summer");

    // Assert
    const pile = alice.store.get(atoms.cardPile("a-summer"));

    expect(pile.total).toBe(10);
    expect(pile.chips.map((chip) => [chip.unit, chip.pending])).toEqual([[opIdOf(alice, 0), true]]);
    expect(pile.landing).toBeDefined();
  });

  it("メンバーにいない端末のカードには、目印を置かない", () => {
    // Arrange
    const room = bettingRoom();

    // Act
    const { store } = new FakeNetwork(room).connect("nobody");

    // Assert
    expect(store.get(atoms.cardPile("a-summer")).landing).toBeUndefined();
  });

  it("ほかのカードにチップが届いても、同じ山を返す（描き直さない）", () => {
    // Arrange
    const { room, network, alice } = bettingTerminal();
    const before = alice.store.get(atoms.cardPile("a-summer"));

    // Act
    network.send(room.bob, place("b:1", "a-tears", 100));

    // Assert
    expect(alice.store.get(atoms.cardPile("a-tears")).total).toBe(100);
    expect(alice.store.get(atoms.cardPile("a-summer"))).toBe(before);
  });
});

describe("司会者モード", () => {
  /** アリス（司会者）とボブの端末をつないだロビー。 */
  function lobbyTerminals() {
    const room = lobbyRoom();
    const network = new FakeNetwork(room);
    return { room, network, alice: network.connect(room.alice), bob: network.connect(room.bob) };
  }

  it("参加証も局面もないうちは、司会者モードでも代わるかを聞いてもいず、司会者のシートも閉じている", () => {
    // Arrange
    const store = createStore();

    // Act
    const state = [store.get(atoms.hostMode), store.get(atoms.hostBusy), store.get(atoms.hostSheetOpen)];

    // Assert
    expect(state).toEqual([false, false, false]);
  });

  it("オンにすると、返事を待たずにスイッチをオンにし、ほかの人がオンだったら戻して代わるかを聞く", () => {
    // Arrange
    const { bob } = lobbyTerminals();

    // Act
    bob.store.set(atoms.setHostMode, true);
    const shown = [bob.store.get(atoms.hostSwitch), bob.store.get(atoms.hostMode)];
    bob.flush();

    // Assert
    expect(shown).toEqual([true, false]);
    expect(bob.store.get(atoms.hostSwitch)).toBe(false);
    expect(bob.store.get(atoms.hostBusy)).toBe(true);
  });

  it("オフにすると、返事を待たずにスイッチをオフにする（司会の操作は局面が届くまで出す）", () => {
    // Arrange
    const { alice } = lobbyTerminals();

    // Act
    alice.store.set(atoms.setHostMode, false);
    const shown = [alice.store.get(atoms.hostSwitch), alice.store.get(atoms.hostMode)];
    alice.flush();

    // Assert
    expect(shown).toEqual([false, true]);
    expect(alice.store.get(atoms.hostSwitch)).toBe(false);
  });

  it("代わるかを聞くときは司会者の名前を出し、聞き終えて閉じるあいだも同じ名前を出したままにする", () => {
    // Arrange
    const { network, room, bob } = lobbyTerminals();
    bob.store.set(atoms.setHostMode, true);
    bob.flush();
    const asking = bob.store.get(atoms.askedHostName);

    // Act: 司会者がオフにして代わる人がいなくなり、ボブが聞くのをやめる
    network.send(room.alice, { type: "host.release" });
    bob.store.set(atoms.cancelTakeOver);

    // Assert
    expect(asking).toBe("アリス");
    expect(bob.store.get(atoms.hostBusy)).toBe(false);
    expect(bob.store.get(atoms.askedHostName)).toBe("アリス");
  });

  it("代わるかを聞くときに司会者がまだ分からなければ「ほかの人」と出す", () => {
    // Arrange: 局面が届く前に、オンを送って host.busy が返った
    const store = createStore();
    store.set(atoms.setHostMode, true);

    // Act
    store.set(atoms.receive, { type: "host.busy", hostId: "someone" });

    // Assert
    expect(store.get(atoms.hostBusy)).toBe(true);
    expect(store.get(atoms.askedHostName)).toBe("他の人");
  });

  it("まだ聞いていなければ、代わるかを聞く司会者の名前はない", () => {
    // Act
    const name = createStore().get(atoms.askedHostName);

    // Assert
    expect(name).toBeNull();
  });

  it("代わると、返事を待たずにスイッチをオンにする", () => {
    // Arrange
    const { bob } = lobbyTerminals();
    bob.store.set(atoms.setHostMode, true);
    bob.flush();

    // Act
    bob.store.set(atoms.takeOverHost);
    const shown = bob.store.get(atoms.hostSwitch);
    bob.flush();

    // Assert
    expect(shown).toBe(true);
    expect(bob.store.get(atoms.hostSwitch)).toBe(true);
  });

  it("オフの返事より先にほかの人の局面が届いても、スイッチはオフのまま", () => {
    // Arrange
    const { network, room, alice } = lobbyTerminals();
    alice.store.set(atoms.setHostMode, false);

    // Act
    network.send(room.bob, { type: "member.update", teamId: "t3" });

    // Assert
    expect(alice.store.get(atoms.hostSwitch)).toBe(false);
    expect(alice.store.get(atoms.hostMode)).toBe(true);
  });

  it("オンを送ったあと、その返事より先に司会者がほかの人から外れても、スイッチはオンのまま待つ", () => {
    // Arrange: アリスが司会者で、ボブがオンを送る
    const { network, room, bob } = lobbyTerminals();
    bob.store.set(atoms.setHostMode, true);

    // Act: ボブのオンが届く前に、アリスがオフにする（司会者が代わったが、ボブにではない）
    network.send(room.alice, { type: "host.release" });

    // Assert
    expect(bob.store.get(atoms.host)).toBeNull();
    expect(bob.store.get(atoms.hostSwitch)).toBe(true);
  });

  it("つなぎ直したら、送ったオン・オフの返事を待つのをやめ、局面のとおりに出す", () => {
    // Arrange
    const { alice } = lobbyTerminals();
    alice.store.set(atoms.setHostMode, false);
    alice.drop();

    // Act
    alice.reconnect();

    // Assert
    expect(alice.store.get(atoms.hostSwitch)).toBe(true);
  });

  it("誰も司会者でないときにオンとオフを続けて送ると、ほかの人の局面が先に届いても、スイッチはオフのまま動かない", () => {
    // Arrange
    const { network, room, alice, bob } = lobbyTerminals();
    alice.store.set(atoms.setHostMode, false);
    alice.flush();
    bob.store.set(atoms.setHostMode, true);
    bob.store.set(atoms.setHostMode, false);
    const seen: boolean[] = [];
    bob.store.sub(atoms.hostSwitch, () => {
      seen.push(bob.store.get(atoms.hostSwitch));
    });

    // Act
    network.send(room.alice, { type: "member.update", teamId: "t3" });
    bob.flush();

    // Assert
    expect(seen).toEqual([]);
    expect(bob.store.get(atoms.hostSwitch)).toBe(false);
    expect(bob.store.get(atoms.host)).toBeNull();
  });

  it("スイッチは、返事を待っていなければルームの司会者かどうか", () => {
    // Arrange
    const { alice, bob } = lobbyTerminals();

    // Act
    const switches = [alice.store.get(atoms.hostSwitch), bob.store.get(atoms.hostSwitch)];

    // Assert
    expect(switches).toEqual([true, false]);
  });

  it("司会者モードは、ルームの司会者が自分のときだけオンで、司会者の名前を読める", () => {
    // Arrange
    const { alice, bob } = lobbyTerminals();

    // Act
    const modes = [alice.store.get(atoms.hostMode), bob.store.get(atoms.hostMode)];

    // Assert
    expect(modes).toEqual([true, false]);
    expect(bob.store.get(atoms.host)?.nickname).toBe("アリス");
  });

  it("ほかの人がオンのときにオンにすると、代わるかを聞く印が立ち、まだ代わらない", () => {
    // Arrange
    const { alice, bob } = lobbyTerminals();

    // Act
    bob.store.set(atoms.setHostMode, true);
    bob.flush();

    // Assert
    expect(bob.sent.at(-1)).toEqual({ type: "host.claim", takeover: false });
    expect(bob.store.get(atoms.hostBusy)).toBe(true);
    expect(bob.store.get(atoms.host)?.id).toBe(alice.memberId);
    expect(bob.store.get(atoms.hostMode)).toBe(false);
    expect(alice.store.get(atoms.hostMode)).toBe(true);
  });

  it("代わると、自分がオンになり、前の司会者の端末ではオフになる", () => {
    // Arrange
    const { alice, bob } = lobbyTerminals();
    bob.store.set(atoms.setHostMode, true);
    bob.flush();

    // Act
    bob.store.set(atoms.takeOverHost);
    const asking = bob.store.get(atoms.hostBusy);
    bob.flush();

    // Assert
    expect(bob.sent.at(-1)).toEqual({ type: "host.claim", takeover: true });
    expect(asking).toBe(false);
    expect(bob.store.get(atoms.hostMode)).toBe(true);
    expect(alice.store.get(atoms.hostMode)).toBe(false);
  });

  it("オンを送ったまま切れ、つなぎ直した局面でオンになっていなければ、スイッチを戻して知らせる", () => {
    // Arrange
    const { bob } = lobbyTerminals();
    bob.store.set(atoms.setHostMode, true);
    const sending = bob.store.get(atoms.hostSwitch);
    bob.drop();

    // Act
    bob.reconnect();

    // Assert
    expect(sending).toBe(true);
    expect(bob.store.get(atoms.hostSwitch)).toBe(false);
    expect(bob.store.get(atoms.notice)?.text).toBe("司会者モードを切り替えられませんでした");
  });

  it("代わるのを送ったまま切れても、ルームに届いてオンになっていれば知らせない", () => {
    // Arrange
    const { bob } = lobbyTerminals();
    bob.store.set(atoms.setHostMode, true);
    bob.flush();
    bob.store.set(atoms.takeOverHost);
    bob.drop({ reached: 1 });

    // Act
    bob.reconnect();

    // Assert
    expect(bob.store.get(atoms.hostMode)).toBe(true);
    expect(bob.store.get(atoms.notice)).toBeNull();
  });

  it("ロビーで開いた司会者のシートは、チームを足しても（版が進んでも）開いたまま", () => {
    // Arrange
    const { room, network, alice } = lobbyTerminals();
    alice.store.set(atoms.hostSheetOpen, true);

    // Act
    network.go(room.alice, { kind: "addTeam" });

    // Assert
    expect(alice.store.get(atoms.hostSheetOpen)).toBe(true);
  });

  it("みんなが見る局面（デモ）に進むとシートを閉じ、そこで開き直したら開いたまま", () => {
    // Arrange
    const { room, network, alice } = lobbyTerminals();
    alice.store.set(atoms.hostSheetOpen, true);

    // Act
    network.go(room.alice, { kind: "demoStart" });
    const closed = alice.store.get(atoms.hostSheetOpen);
    alice.store.set(atoms.hostSheetOpen, true);

    // Assert
    expect(closed).toBe(false);
    expect(alice.store.get(atoms.hostSheetOpen)).toBe(true);
  });

  it("締めたあと同期を始めたらシートを閉じ（操作は盤面の下）、歌唱中に開き直したら開いたまま", () => {
    // Arrange
    const { network, room, alice } = lockedTerminal();
    alice.store.set(atoms.hostSheetOpen, true);

    // Act
    network.go(room.alice, { kind: "syncStart" });
    const closed = alice.store.get(atoms.hostSheetOpen);
    alice.store.set(atoms.hostSheetOpen, true);
    network.go(room.alice, { kind: "syncAdjust", deltaMs: 1000 });

    // Assert
    expect(closed).toBe(false);
    expect(alice.store.get(atoms.hostSheetOpen)).toBe(true);
  });

  it("歌唱中に開示して取り消したら、シートは開いたまま", () => {
    // Arrange
    const { network, room, alice } = lockedTerminal();
    network.go(room.alice, { kind: "syncStart" });
    network.go(room.alice, { kind: "reveal" });
    alice.store.set(atoms.hostSheetOpen, true);

    // Act
    network.go(room.alice, { kind: "undo" });

    // Assert
    expect(alice.store.get(atoms.stage)).toBe("locked");
    expect(alice.store.get(atoms.hostSheetOpen)).toBe(true);
  });

  it("みんなが見る局面で閉じたシートは、見ない局面（ロビー）に戻っても閉じたまま", () => {
    // Arrange
    const { room, network, alice } = lobbyTerminals();
    alice.store.set(atoms.hostSheetOpen, true);
    network.go(room.alice, { kind: "demoStart" });

    // Act
    network.go(room.alice, { kind: "demoEnd" });

    // Assert
    expect(alice.store.get(atoms.stage)).toBe("lobby");
    expect(alice.store.get(atoms.hostSheetOpen)).toBe(false);
  });

  it("司会者のシートは閉じたところから始め、曲を待つ局面（みんなが見ない局面）へ進んでも開いたまま", () => {
    // Arrange
    const { room, network, alice } = lobbyTerminals();
    const first = alice.store.get(atoms.hostSheetOpen);
    alice.store.set(atoms.hostSheetOpen, true);

    // Act
    network.go(room.alice, { kind: "startGame" });

    // Assert
    expect(first).toBe(false);
    expect(alice.store.get(atoms.stage)).toBe("waiting");
    expect(alice.store.get(atoms.hostSheetOpen)).toBe(true);
  });

  it("みんなが見る局面で開いたシートは、見ない局面（ロビー）へ戻っても、つなぎ直して同じ局面が届いても開いたまま", () => {
    // Arrange
    const { room, network, alice } = lobbyTerminals();
    network.go(room.alice, { kind: "demoStart" });
    alice.store.set(atoms.hostSheetOpen, true);

    // Act
    alice.drop();
    alice.reconnect();
    const reconnected = alice.store.get(atoms.hostSheetOpen);
    network.go(room.alice, { kind: "demoEnd" });

    // Assert
    expect(reconnected).toBe(true);
    expect(alice.store.get(atoms.stage)).toBe("lobby");
    expect(alice.store.get(atoms.hostSheetOpen)).toBe(true);
  });

  it("切れているあいだに局面が進み、つなぎ直したら同じ見る局面（受付中）でも別の版なので閉じる", () => {
    // Arrange
    const room = bettingRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);
    alice.store.set(atoms.hostSheetOpen, true);
    alice.drop();
    network.go(room.alice, { kind: "abort" });
    network.go(room.alice, { kind: "betStart" });

    // Act
    alice.reconnect();

    // Assert
    expect(alice.store.get(atoms.stage)).toBe("betting");
    expect(alice.store.get(atoms.hostSheetOpen)).toBe(false);
  });

  it("結果の画面で開いたシートは、歌手を変えても（曲を待つ局面に移るので）開いたまま", () => {
    // Arrange
    const room = revealedRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);
    alice.store.set(atoms.hostSheetOpen, true);

    // Act
    network.go(room.alice, { kind: "changeArtist", artistId: artistB.artist.id });

    // Assert
    expect(alice.store.get(atoms.stage)).toBe("waiting");
    expect(alice.store.get(atoms.snapshot)?.artistId).toBe(artistB.artist.id);
    expect(alice.store.get(atoms.hostSheetOpen)).toBe(true);
  });

  it("司会者が代わるとシートを閉じ、また司会者になっても閉じたところから始める", () => {
    // Arrange
    const { alice, bob } = lobbyTerminals();
    alice.store.set(atoms.hostSheetOpen, true);

    // Act
    bob.store.set(atoms.setHostMode, true);
    bob.flush();
    bob.store.set(atoms.takeOverHost);
    bob.flush();
    const afterLoss = alice.store.get(atoms.hostSheetOpen);
    alice.store.set(atoms.setHostMode, true);
    alice.flush();
    alice.store.set(atoms.takeOverHost);
    alice.flush();

    // Assert
    expect(afterLoss).toBe(false);
    expect(alice.store.get(atoms.hostMode)).toBe(true);
    expect(alice.store.get(atoms.hostSheetOpen)).toBe(false);
  });

  it("代わるのをやめると、何も送らずに印を下ろす", () => {
    // Arrange
    const { bob } = lobbyTerminals();
    bob.store.set(atoms.setHostMode, true);
    bob.flush();
    const sent = bob.sent.length;

    // Act
    bob.store.set(atoms.cancelTakeOver);

    // Assert
    expect(bob.store.get(atoms.hostBusy)).toBe(false);
    expect(bob.sent).toHaveLength(sent);
  });

  it("オフにすると、ルームの司会者がいなくなる", () => {
    // Arrange
    const { alice, bob } = lobbyTerminals();

    // Act
    alice.store.set(atoms.setHostMode, false);
    alice.flush();

    // Assert
    expect(alice.sent.at(-1)).toEqual({ type: "host.release" });
    expect(alice.store.get(atoms.hostMode)).toBe(false);
    expect(bob.store.get(atoms.host)).toBeNull();
  });

  it("送った操作より先に司会者が代わっていたら、代わったことを知らせて返事待ちを終える", () => {
    // Arrange
    const { network, room, alice } = lobbyTerminals();
    alice.store.set(atoms.requestAdmin, { kind: "addTeam" });
    network.send(room.bob, { type: "host.claim", takeover: true });

    // Act
    alice.flush();

    // Assert
    expect(alice.store.get(atoms.notice)?.text).toBe("司会者が交代しました");
    expect(alice.store.get(atoms.adminBusy)).toBe(false);
  });

  it("同じ人のほかのタブでオンにしようとした分は、代わるかを聞かない", () => {
    // Arrange
    const { network, room } = lobbyTerminals();
    const [pressed, other] = [network.connect(room.bob), network.connect(room.bob)];

    // Act
    pressed.store.set(atoms.setHostMode, true);
    pressed.flush();
    other.flush();

    // Assert
    expect(pressed.store.get(atoms.hostBusy)).toBe(true);
    expect(other.store.get(atoms.hostBusy)).toBe(false);
  });

  it("オンにしようとしてから断られるまでに、ほかの変更の局面が届いても、代わるかを聞く", () => {
    // Arrange
    const { network, room, bob } = lobbyTerminals();
    bob.store.set(atoms.setHostMode, true);
    network.send(room.alice, { type: "member.update", nickname: "アリス2" });

    // Act
    bob.flush();

    // Assert
    expect(bob.store.get(atoms.hostBusy)).toBe(true);
  });

  it("代わるかを聞いているあいだに、司会者の代わらない局面が届いても、聞き続ける", () => {
    // Arrange
    const { network, room, bob } = lobbyTerminals();
    bob.store.set(atoms.setHostMode, true);
    bob.flush();

    // Act
    network.send(room.alice, { type: "member.update", nickname: "アリス2" });

    // Assert
    expect(bob.store.get(atoms.hostBusy)).toBe(true);
  });

  it("一度聞いて答えたタブには、同じ人のほかのタブでオンにしようとした分を聞かない", () => {
    // Arrange
    const { network, room } = lobbyTerminals();
    const [first, second] = [network.connect(room.bob), network.connect(room.bob)];
    first.store.set(atoms.setHostMode, true);
    first.flush();
    first.store.set(atoms.cancelTakeOver);

    // Act
    second.store.set(atoms.setHostMode, true);
    second.flush();

    // Assert
    expect(second.store.get(atoms.hostBusy)).toBe(true);
    expect(first.store.get(atoms.hostBusy)).toBe(false);
  });

  it("オンにできたタブには、そのあと同じ人のほかのタブでオンにしようとした分を聞かない", () => {
    // Arrange: 司会者がいないときにボブの1つめのタブでオンにし、そのあとアリスが代わった
    const { network, room } = lobbyTerminals();
    network.send(room.alice, { type: "host.release" });
    const [first, second] = [network.connect(room.bob), network.connect(room.bob)];
    first.store.set(atoms.setHostMode, true);
    first.flush();
    network.send(room.alice, { type: "host.claim", takeover: true });

    // Act
    second.store.set(atoms.setHostMode, true);
    second.flush();

    // Assert
    expect(second.store.get(atoms.hostBusy)).toBe(true);
    expect(second.store.get(atoms.host)?.id).toBe(room.alice);
    expect(first.store.get(atoms.hostBusy)).toBe(false);
  });

  it("代わるかを聞いているあいだに切れてつなぎ直したら、聞くのをやめ、ほかのタブの分も聞かない", () => {
    // Arrange: オンにしようとした返事が届く前に切れた
    const { network, room, bob } = lobbyTerminals();
    bob.store.set(atoms.setHostMode, true);
    bob.drop({ reached: 1 });
    bob.reconnect();

    // Act
    network.send(room.bob, { type: "host.claim", takeover: false });

    // Assert
    expect(bob.store.get(atoms.hostBusy)).toBe(false);
    expect(bob.store.get(atoms.hostMode)).toBe(false);
  });

  it("代わるかを聞いているあいだに司会者がオフにしたら、聞くのをやめる", () => {
    // Arrange
    const { alice, bob } = lobbyTerminals();
    bob.store.set(atoms.setHostMode, true);
    bob.flush();

    // Act
    alice.store.set(atoms.setHostMode, false);
    alice.flush();
    bob.flush();

    // Assert
    expect(bob.store.get(atoms.hostBusy)).toBe(false);
    expect(bob.store.get(atoms.host)).toBeNull();
  });

  it("確認ダイアログを開いているあいだに局面が進んだら、ダイアログを閉じる", () => {
    // Arrange
    const { network, room, alice } = lobbyTerminals();
    alice.store.set(atoms.requestAdmin, { kind: "playAgain" });

    // Act
    network.go(room.alice, { kind: "startGame" });

    // Assert
    expect(alice.store.get(atoms.hostMode)).toBe(true);
    expect(alice.store.get(atoms.confirm)).toBeNull();
  });

  it("確認ダイアログを開いているあいだに司会者が代わったら、ダイアログを閉じる", () => {
    // Arrange
    const { alice, bob } = lobbyTerminals();
    alice.store.set(atoms.requestAdmin, { kind: "playAgain" });
    bob.store.set(atoms.takeOverHost);
    bob.flush();

    // Act
    alice.flush();

    // Assert
    expect(alice.store.get(atoms.hostMode)).toBe(false);
    expect(alice.store.get(atoms.confirm)).toBeNull();
  });

  it("チームに入っていない人は、自分のチームがない", () => {
    // Arrange
    const { room, network } = lobbyTerminals();
    const mc = joinAs(room.core, "司会", null);

    // Act
    const terminal = network.connect(mc);

    // Assert
    expect(terminal.store.get(atoms.myTeam)).toBeNull();
    expect(terminal.store.get(atoms.myTeamId)).toBeUndefined();
  });

  it("チームに入っていない人は、ロビーでチームとは別の欄に並ぶ", () => {
    // Arrange
    const room = lobbyRoom();
    const mc = joinAs(room.core, "司会", null);

    // Act
    const alice = new FakeNetwork(room).connect(room.alice);

    // Assert
    expect(alice.store.get(atoms.teamlessMembers).map((member) => member.id)).toEqual([mc]);
    expect(alice.store.get(atoms.teamless)).toBe(false);
  });

  it("チームに入っていない人は、受付中でも賭けられない", () => {
    // Arrange
    const room = lobbyRoom();
    const mc = joinAs(room.core, "司会", null);
    room.go({ kind: "startGame" });
    room.go({ kind: "changeArtist", artistId: "artist-a" });
    room.go({ kind: "showTitle", songId: "a1" });
    room.go({ kind: "betStart" });
    const network = new FakeNetwork(room);

    // Act
    const [terminal, alice] = [network.connect(mc), network.connect(room.alice)];

    // Assert
    expect(terminal.store.get(atoms.teamless)).toBe(true);
    expect(terminal.store.get(atoms.canBet)).toBe(false);
    expect(alice.store.get(atoms.canBet)).toBe(true);
  });

  it("ロビーのデモでチームを抜けても、抜ける前に置いたチップは外せる（サーバーと同じ）", () => {
    // Arrange
    const room = lobbyRoom();
    const network = new FakeNetwork(room);
    const bob = network.connect(room.bob);
    network.go(room.alice, { kind: "demoStart" });
    bob.store.set(atoms.placeBet, "d1");
    bob.flush();
    bob.store.set(atoms.updateMember, { teamId: null });
    bob.flush();

    // Act
    const rows = bob.store.get(atoms.betRows);
    const undone = bob.store.set(atoms.undoLast);
    bob.flush();

    // Assert
    expect(undone).not.toBeNull();
    expect(rows).toMatchObject([{ mine: true, wordId: "d1" }]);
    expect(bob.store.get(atoms.canBet)).toBe(false);
    expect(bob.store.get(atoms.canUndo)).toBe(true);
    expect(bob.store.get(atoms.cardPile("d1")).total).toBe(0);
  });
});

describe("チームを減らす", () => {
  it("減らすと、返事を待たずに最後のチームを外して見せ、受け付けたら1つだけ減っている", () => {
    // Arrange: 4チームにしておく（2回外して見せたら3つ目も消える）
    const room = lobbyRoom();
    room.go({ kind: "addTeam" });
    const alice = new FakeNetwork(room).connect(room.alice);
    const seen: string[][] = [];
    alice.store.sub(atoms.teamIds, () => {
      seen.push([...alice.store.get(atoms.teamIds)]);
    });

    // Act
    alice.store.set(atoms.requestAdmin, { kind: "removeTeam" });
    const shown = alice.store.get(atoms.teamIds);
    alice.flush();

    // Assert
    expect(shown).toEqual(["t1", "t2", "t3"]);
    expect(seen).toEqual([["t1", "t2", "t3"]]);
    expect(alice.store.get(atoms.roomTeams)?.map((team) => team.id)).toEqual(["t1", "t2", "t3"]);
    expect(alice.store.get(atoms.adminBusy)).toBe(false);
  });

  it("減らす返事を待つあいだに最後のチームに人が入ったら、外して見せるのをやめ、断られてもそのまま", () => {
    // Arrange
    const room = lobbyRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);
    alice.store.set(atoms.requestAdmin, { kind: "removeTeam" });

    // Act
    network.send(room.bob, { type: "member.update", teamId: "t3" });
    const shown = alice.store.get(atoms.teamIds);
    alice.flush();

    // Assert
    expect(shown).toEqual(["t1", "t2", "t3"]);
    expect(alice.store.get(atoms.teamIds)).toEqual(["t1", "t2", "t3"]);
    expect(alice.store.get(atoms.adminBusy)).toBe(false);
  });

  it("最後のチームから抜けるのを送ったすぐあとに減らすと、抜けたあとのチームで外して見せる（サーバーも順に受ける）", () => {
    // Arrange: 司会者のアリスだけが最後のチームにいる
    const room = lobbyRoom();
    room.core.handle(room.alice, { type: "member.update", teamId: "t3" });
    const alice = new FakeNetwork(room).connect(room.alice);
    alice.store.set(atoms.updateMember, { teamId: "t1" });

    // Act
    alice.store.set(atoms.requestAdmin, { kind: "removeTeam" });
    const shown = alice.store.get(atoms.teamIds);
    alice.flush();

    // Assert
    expect(shown).toEqual(["t1", "t2"]);
    expect(alice.store.get(atoms.teamIds)).toEqual(["t1", "t2"]);
    expect(alice.store.get(atoms.myTeamId)).toBe("t1");
  });

  it("チームを増やす返事を待つあいだは、どのチームも外して見せない", () => {
    // Arrange
    const room = lobbyRoom();
    const alice = new FakeNetwork(room).connect(room.alice);

    // Act
    alice.store.set(atoms.requestAdmin, { kind: "addTeam" });

    // Assert
    expect(alice.store.get(atoms.adminBusy)).toBe(true);
    expect(alice.store.get(atoms.teamIds)).toEqual(["t1", "t2", "t3"]);
  });

  it("ロビーでないときは、減らすのを送っても外して見せない（サーバーが断る）", () => {
    // Arrange
    const room = startedRoom();
    const alice = new FakeNetwork(room).connect(room.alice);

    // Act
    alice.store.set(atoms.requestAdmin, { kind: "removeTeam" });

    // Assert
    expect(alice.store.get(atoms.adminBusy)).toBe(true);
    expect(alice.store.get(atoms.teamIds)).toEqual(["t1", "t2", "t3"]);
  });

  it("デモ中は、減らすのを送っても外して見せない（サーバーが断る）", () => {
    // Arrange
    const room = lobbyRoom();
    room.go({ kind: "demoStart" });
    const alice = new FakeNetwork(room).connect(room.alice);

    // Act
    alice.store.set(atoms.requestAdmin, { kind: "removeTeam" });

    // Assert
    expect(alice.store.get(atoms.teamIds)).toEqual(["t1", "t2", "t3"]);
  });

  it("下限より多く、最後のチームにだれもいなければ減らせる", () => {
    // Arrange
    const room = lobbyRoom();
    const alice = new FakeNetwork(room).connect(room.alice);

    // Act
    const block = alice.store.get(atoms.removeTeamBlocked);

    // Assert
    expect(alice.store.get(atoms.teamIds)).toEqual(["t1", "t2", "t3"]);
    expect(block).toBeNull();
  });

  it("下限（2チーム）では、最後のチームにだれもいなくても減らせない", () => {
    // Arrange
    const room = lobbyRoom();
    room.go({ kind: "removeTeam" });
    room.core.handle(room.bob, { type: "member.update", teamId: "t1" });
    const alice = new FakeNetwork(room).connect(room.alice);

    // Act
    const block = alice.store.get(atoms.removeTeamBlocked);

    // Assert
    expect(alice.store.get(atoms.teamIds)).toEqual(["t1", "t2"]);
    expect(block).toBe("fewest");
  });

  it("最後のチームにだれかいれば減らせない", () => {
    // Arrange
    const room = lobbyRoom();
    joinAs(room.core, "キャロル", "t3");
    const alice = new FakeNetwork(room).connect(room.alice);

    // Act
    const block = alice.store.get(atoms.removeTeamBlocked);

    // Assert
    expect(block).toBe("occupied");
  });
});
