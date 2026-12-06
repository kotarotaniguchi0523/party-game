import { describe, expect, it } from "vite-plus/test";
import * as atoms from "../src/client/atoms";
import { bettingView, chip, roomStore } from "./room-store";

// 局面から出す、画面のための値（自分、自チーム、賭けられるか、ラウンドの番号、盤面、カードの山）

describe("自分と自チーム", () => {
  it("2人目のメンバーの端末では、2人目とそのチームが自分と自チーム", () => {
    // Act
    const { store } = roomStore(bettingView, "m2");

    // Assert
    expect(store.get(atoms.me)?.id).toBe("m2");
    expect(store.get(atoms.myTeam)?.id).toBe("t2");
  });

  it("メンバーにいない端末は、受付中でもチップを置けない", () => {
    // Arrange
    const { store, sent } = roomStore(bettingView, "m9");

    // Act
    const placed = store.set(atoms.placeBet, "w1");

    // Assert
    expect(store.get(atoms.canBet)).toBe(false);
    expect(placed).toBeNull();
    expect(sent).toEqual([]);
  });

  it("司会者モードは、最初はオフ", () => {
    // Act
    const { store } = roomStore();

    // Assert
    expect(store.get(atoms.hostMode)).toBe(false);
  });

  it("局面が届く前は、チームの並びは空", () => {
    // Act
    const { store } = roomStore(null);

    // Assert
    expect(store.get(atoms.teamIds)).toEqual([]);
  });
});

describe("賭けられる局面", () => {
  it("受付終了（締切時刻はもうない）では置けない", () => {
    // Arrange
    const { store, sent } = roomStore({ ...bettingView, phase: "locked", deadline: null });

    // Act
    const placed = store.set(atoms.placeBet, "w1");

    // Assert
    expect(store.get(atoms.canBet)).toBe(false);
    expect(placed).toBeNull();
    expect(sent).toEqual([]);
  });
});

describe("ラウンドの番号", () => {
  it("曲を待っているあいだ、曲名を出したあと、受付終了は、次の曲かいまの曲を数える", () => {
    for (const phase of ["waiting", "titleShown", "locked"] as const) {
      // Arrange
      const { store, snapshot } = roomStore(null);

      // Act
      snapshot({ ...bettingView, phase, songId: phase === "waiting" ? null : "s1", deadline: null, played: 2 });

      // Assert
      expect(store.get(atoms.round), phase).toBe(3);
    }
  });
});

describe("盤面", () => {
  it("本番の曲の盤面にはデモの印を付けず、練習の盤面には付ける", () => {
    // Arrange
    const { store, snapshot } = roomStore();
    const real = store.get(atoms.table).demo;

    // Act
    snapshot({
      ...bettingView,
      version: 4,
      phase: "waiting",
      songId: null,
      deadline: null,
      demo: { phase: "practicing", coins: { t1: 1000, t2: 1000 }, bets: [] },
    });

    // Assert
    expect(real).toBe(false);
    expect(store.get(atoms.table).demo).toBe(true);
  });

  it("同じ曲のまま受付が締め切られても、同じ盤面を返す", () => {
    // Arrange
    const { store, snapshot } = roomStore();
    const first = store.get(atoms.board);

    // Act
    snapshot({ ...bettingView, version: 4, phase: "locked", deadline: null });

    // Assert
    expect(store.get(atoms.board)).toBe(first);
  });

  it("賭けだけが届いたときは同じ盤面を返し、曲が変わったら新しい曲の盤面にする", () => {
    // Arrange
    const { store, receive, snapshot } = roomStore();
    const first = store.get(atoms.board);

    // Act
    receive({
      type: "bet.applied",
      op: { kind: "place", bet: chip("x", "m2", "w2", 10) },
      teamId: "t2",
      coins: 990,
      demo: false,
    });
    const afterBet = store.get(atoms.board);
    snapshot({ ...bettingView, version: 5, songId: "s2", played: 1 });

    // Assert
    expect(afterBet).toBe(first);
    expect(store.get(atoms.board).map((word) => word.id)).toEqual(["w1", "w2", "w3"]);
  });
});

describe("カードの山", () => {
  it("ほかのカードにチップが届いても、変わっていないカードの山は同じ配列のまま", () => {
    // Arrange: 夏に自分のチップが1枚ある
    const { store, receive } = roomStore({ ...bettingView, bets: [chip("a", "m1", "w1", 10)] });
    const before = store.get(atoms.cardStack("w1"));

    // Act
    receive({
      type: "bet.applied",
      op: { kind: "place", bet: chip("x", "m2", "w2", 10) },
      teamId: "t2",
      coins: 990,
      demo: false,
    });

    // Assert
    expect(store.get(atoms.cardStack("w1"))).toBe(before);
  });

  it("同じカードに2枚目が届いたら、山は2枚になる", () => {
    // Arrange: 夏に自分のチップが1枚ある
    const { store, receive } = roomStore({ ...bettingView, bets: [chip("a", "m1", "w1", 10)] });
    store.get(atoms.cardStack("w1"));

    // Act
    receive({
      type: "bet.applied",
      op: { kind: "place", bet: chip("x", "m2", "w1", 50) },
      teamId: "t2",
      coins: 950,
      demo: false,
    });

    // Assert
    expect(store.get(atoms.cardStack("w1")).map((each) => each.opId)).toEqual(["a", "x"]);
  });

  it("枚数が同じでも、チップが入れ替わったら新しいチップの山にする", () => {
    // Arrange: 夏にボブのチップが1枚ある
    const { store, snapshot } = roomStore({ ...bettingView, bets: [chip("a", "m2", "w1", 10)] });
    store.get(atoms.cardStack("w1"));

    // Act: つなぎ直さずに届いた局面で、そのチップが外され、別のチップが置かれていた
    snapshot({ ...bettingView, version: 4, bets: [chip("b", "m2", "w1", 10)] });

    // Assert
    expect(store.get(atoms.cardStack("w1")).map((each) => each.opId)).toEqual(["b"]);
  });

  it("2枚のうち最後の1枚を外しているあいだは、その1枚だけを取り消し中として見せる", () => {
    // Arrange: 夏に自分のチップが2枚ある
    const { store } = roomStore({ ...bettingView, bets: [chip("a", "m1", "w1", 10), chip("b", "m1", "w1", 50)] });
    store.get(atoms.cardStack("w1"));

    // Act
    store.set(atoms.undoLast);

    // Assert
    expect(store.get(atoms.cardStack("w1"))).toMatchObject([
      { opId: "a", pending: false },
      { opId: "b", pending: true },
    ]);
  });
});
