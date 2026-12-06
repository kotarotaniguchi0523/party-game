/**
 * 端末の状態（atoms）。本物の RoomCore で局面を作り、偽の WebSocket（FakeNetwork）で本物の store につなぐ。
 * 確かめるのは画面が読むもの（盤面、カードのチップ、残高、知らせ、確認ダイアログ、演出の印）と、ルームへ送ったメッセージだけ。
 */
import { describe, expect, it } from "vite-plus/test";
import * as atoms from "../src/client/atoms";
import { withoutAnswers } from "../src/shared/dataset";
import { DEFAULT_SETTINGS } from "../src/shared/rules";
import {
  bettingRoom,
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
  type SeatBet,
  type Terminal,
} from "./fixtures";

/** BETスタートした曲A1 のルームに、アリス（t1）の端末をつなぐ。 */
function bettingTerminal(settings = DEFAULT_SETTINGS) {
  const room = bettingRoom(settings);
  const network = new FakeNetwork(room);
  return { room, network, alice: network.connect(room.alice) };
}

/** 締め切った曲A1 のルームに、アリスの端末をつなぐ。 */
function lockedTerminal(bets: readonly SeatBet[] = []) {
  const room = lockedRoom(bets);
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
    expect(store.get(atoms.data)).toEqual(datasets.map((each) => withoutAnswers(each)));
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
  /** アリスの端末と、同じルームのボブの端末。 */
  function twoTeams() {
    const terminal = bettingTerminal();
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

  it("同じ参加証のほかのタブで置いたチップの却下は、そのタブでだけ知らせる", () => {
    // Arrange
    const { room, network, alice } = bettingTerminal();
    const otherTab = network.connect(room.alice);
    otherTab.store.set(atoms.placeBet, "a-summer");
    room.clock.now = room.core.alarmAt()!;

    // Act
    otherTab.flush();

    // Assert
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
    expect(otherTab.store.get(atoms.notice)?.text).toBe("いまはその操作ができません");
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

  it("トレイが飛ばして空にしたら、同じ局面がまた届いても出し直さない", () => {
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

  it("デモの開示の結果も、練習の盤面と賭けから端末で出す（きみ 500 × 1.5 = 750）", () => {
    // Arrange
    const { room, network, alice } = practicing();
    alice.store.set(atoms.selectedChip, 500);
    alice.store.set(atoms.placeBet, "d1");
    alice.flush();

    // Act
    network.go(room.alice, { kind: "demoReveal" });

    // Assert
    expect(alice.store.get(atoms.result)).toEqual({
      answers: ["d1", "d3", "d6"],
      payouts: { t1: 750 },
      deltas: { t1: 250 },
    });
    expect(alice.store.get(atoms.table)).toMatchObject({ demo: true, open: false });
    expect(alice.store.get(atoms.screen)).toBe("board");
  });
});

describe("司会者の操作", () => {
  it("大事な操作は確認を挟み、まだ送らない", () => {
    // Arrange
    const { alice } = lockedTerminal();

    // Act
    alice.store.set(atoms.requestAdmin, { kind: "reveal" });

    // Assert
    expect(alice.store.get(atoms.confirm)).toEqual({ kind: "reveal" });
    expect(alice.sent).toEqual([]);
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

  it("返事を待っているあいだは、次の操作を送らない", () => {
    // Arrange
    const { alice } = lockedTerminal();
    alice.store.set(atoms.admin, { kind: "reveal" });

    // Act
    alice.store.set(atoms.requestAdmin, { kind: "abort" });

    // Assert
    expect(alice.sent).toHaveLength(1);
  });

  it("受け付けた返事が届いたら、返事待ちを終える", () => {
    // Arrange
    const { alice } = lockedTerminal();
    alice.store.set(atoms.requestAdmin, { kind: "abort" });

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
    alice.store.set(atoms.requestAdmin, { kind: "abort" });

    // Act
    network.go(room.bob, { kind: "reveal" });

    // Assert
    expect(alice.store.get(atoms.adminBusy)).toBe(true);
  });

  /** アリスが送った操作より先に、ボブが局面を進めた。アリスの操作は古い版で断られる。 */
  function overtaken() {
    const terminal = lockedTerminal();
    terminal.alice.store.set(atoms.requestAdmin, { kind: "abort" });
    terminal.network.go(terminal.room.bob, { kind: "reveal" });
    return terminal;
  }

  it("ほかの人が先に進めて古い版で断られたら、知らせて返事待ちを終える", () => {
    // Arrange
    const { alice } = overtaken();

    // Act
    alice.flush();

    // Assert
    expect(alice.store.get(atoms.notice)?.text).toBe("ほかの人が先に進めました");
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
    alice.store.set(atoms.requestAdmin, { kind: "abort" });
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

    // Act
    network.go(room.bob, { kind: "reveal" });

    // Assert
    expect(alice.store.get(atoms.confirm)).toBeNull();
    expect(alice.store.get(atoms.screen)).toBe("roundResult");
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

  // 曲A1 の盤面は 夏 ×2.2、涙 ×4.2、自転車 ×14 で、正解は夏と自転車。いちばん高いオッズは自転車
  it.for<{ name: string; bets: SeatBet[]; win: { coins: number; paid: number; tier: string } }>([
    { name: "外れ", bets: [["alice", "a:1", "a-tears", 100]], win: { coins: 0, paid: 0, tier: "none" } },
    // 残高に足されるのは、賭けた分を含めた額
    { name: "少し", bets: [["alice", "a:1", "a-summer", 100]], win: { coins: 120, paid: 220, tier: "small" } },
    { name: "300 以上", bets: [["alice", "a:1", "a-summer", 500]], win: { coins: 600, paid: 1100, tier: "medium" } },
    {
      name: "1000 以上",
      bets: [
        ["alice", "a:1", "a-summer", 500],
        ["alice", "a:2", "a-summer", 500],
      ],
      win: { coins: 1200, paid: 2200, tier: "large" },
    },
    { name: "大穴", bets: [["alice", "a:1", "a-bike", 10]], win: { coins: 130, paid: 140, tier: "jackpot" } },
    { name: "ほかのチームの大穴", bets: [["bob", "b:1", "a-bike", 10]], win: { coins: 0, paid: 0, tier: "none" } },
  ])("増えたコインから演出の段階を決める: $name", ({ bets, win }) => {
    // Arrange
    const { room, network, alice } = lockedTerminal(bets);

    // Act
    network.go(room.alice, { kind: "reveal" });

    // Assert
    expect(alice.store.get(atoms.myWin)).toEqual(win);
  });
});

describe("ロビー", () => {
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

  it("チームが増えたら、チームの並びが変わる", () => {
    // Arrange
    const room = lobbyRoom();
    const network = new FakeNetwork(room);
    const alice = network.connect(room.alice);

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
    { name: "最後の曲の開示のあと", after: () => {}, phase: "revealed" },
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
    // Arrange
    const sets = sampleDatasets();
    const [artist] = sets;
    const room = startedRoom(DEFAULT_SETTINGS, artist!.artist.id, sets);
    for (const song of artist!.songs.slice(0, DEFAULT_SETTINGS.songCount)) playSong(room, song.id);
    after(room);

    // Act
    const { store } = new FakeNetwork(room).connect(room.alice);

    // Assert
    expect(store.get(atoms.phase)).toBe(phase);
    expect(store.get(atoms.round)).toBe(DEFAULT_SETTINGS.songCount);
  });

  it("順位表はメンバーのいるチームだけを残高の順に載せ、チームの色は全チームの並び順の番号", () => {
    // Arrange: チーム3 はメンバーがいないので載らないが、チーム4 の色は4番目のまま
    const room = lobbyRoom();
    room.go({ kind: "addTeam" });
    const carol = joinAs(room.core, "キャロル", "t4");
    room.go({ kind: "startGame" });
    room.go({ kind: "changeArtist", artistId: "artist-a" });
    playSong(room, "a1", [
      [carol, "c:1", "a-bike", 500], // 当たり: 500 + 7000
      [room.bob, "b:1", "a-tears", 500], // 外れ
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
function playSongUntil(room: ReturnType<typeof startedRoom>, until: "betting" | "revealed") {
  room.go({ kind: "showTitle", songId: "a1" });
  room.go({ kind: "betStart" });
  if (until === "betting") return;
  room.clock.now = room.core.alarmAt()!;
  room.core.deadline();
  room.go({ kind: "reveal" });
}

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
