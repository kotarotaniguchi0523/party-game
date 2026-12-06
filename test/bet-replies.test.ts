import { describe, expect, it } from "vite-plus/test";
import * as atoms from "../src/client/atoms";
import { bettingView, chip, opIdOf, roomStore } from "./room-store";

// 端末がチップの操作の返事（bet.applied、bet.rejected）を受けたときに、カードの山、返事待ち、知らせ、却下の印がどうなるか

describe("置いた、外したの知らせ", () => {
  it("外したの知らせで、そのチップだけがカードから消える", () => {
    // Arrange: 自分のチップが夏に2枚ある
    const { store, receive } = roomStore({
      ...bettingView,
      bets: [chip("a", "m1", "w1", 10), chip("b", "m1", "w1", 50)],
    });

    // Act
    receive({
      type: "bet.applied",
      op: { kind: "undo", opId: "u", target: "a" },
      teamId: "t1",
      coins: 950,
      demo: false,
    });

    // Assert
    expect(store.get(atoms.cardStack("w1")).map((each) => each.opId)).toEqual(["b"]);
  });

  it("同じチップの置いたの知らせが2回届いても、1枚にしかしない", () => {
    // Arrange
    const { store, receive } = roomStore();
    const applied = {
      type: "bet.applied",
      op: { kind: "place", bet: chip("x", "m2", "w2", 100) },
      teamId: "t2",
      coins: 900,
      demo: false,
    } as const;

    // Act
    receive(applied);
    receive(applied);

    // Assert
    expect(store.get(atoms.cardStack("w2")).map((each) => each.opId)).toEqual(["x"]);
  });

  it("返事待ちが2枚あるとき、置いたの知らせが届いた1枚だけが返事待ちでなくなる", () => {
    // Arrange
    const { store, sent, receive } = roomStore();
    store.set(atoms.placeBet, "w1");
    store.set(atoms.placeBet, "w2");
    const [first, second] = sent.map((message) => opIdOf(message));

    // Act
    receive({
      type: "bet.applied",
      op: { kind: "place", bet: chip(first!, "m1", "w1", 10) },
      teamId: "t1",
      coins: 990,
      demo: false,
    });

    // Assert
    expect(store.get(atoms.pendingOps).map((op) => op.opId)).toEqual([second]);
    expect(store.get(atoms.cardStack("w2"))).toMatchObject([{ opId: second, pending: true }]);
  });
});

describe("却下", () => {
  it("同じカードで続けて却下されたら、そのたびに新しい却下の印になる（カードを2回揺らす）", () => {
    // Arrange: 夏に2枚置いて、返事を待っている
    const { store, sent, receive } = roomStore();
    store.set(atoms.placeBet, "w1");
    store.set(atoms.placeBet, "w1");
    const [first, second] = sent.map((message) => opIdOf(message));

    // Act
    receive({ type: "bet.rejected", opId: first!, reason: "closed" });
    const firstMark = store.get(atoms.cardRejection("w1"));
    receive({ type: "bet.rejected", opId: second!, reason: "closed" });
    const secondMark = store.get(atoms.cardRejection("w1"));

    // Assert
    expect(firstMark).not.toBeNull();
    expect(secondMark).not.toBeNull();
    expect(secondMark).not.toBe(firstMark);
  });

  it("残高を超えるタップを続けても、そのたびに新しい却下の印になる", () => {
    // Arrange: 自チームの残高は 100 で、500 のチップを選んでいる
    const { store } = roomStore({
      ...bettingView,
      teams: [
        { id: "t1", name: "チーム1", coins: 100 },
        { id: "t2", name: "チーム2", coins: 1000 },
      ],
    });
    store.set(atoms.selectedChip, 500);

    // Act
    store.set(atoms.placeBet, "w1");
    const firstMark = store.get(atoms.cardRejection("w1"));
    store.set(atoms.placeBet, "w1");
    const secondMark = store.get(atoms.cardRejection("w1"));

    // Assert
    expect(firstMark).not.toBeNull();
    expect(secondMark).not.toBe(firstMark);
  });

  it("却下の印は却下されたカードにだけ付き、次の局面で消える", () => {
    // Arrange
    const { store, sent, receive, snapshot } = roomStore();
    store.set(atoms.placeBet, "w2");

    // Act
    receive({ type: "bet.rejected", opId: opIdOf(sent[0]), reason: "insufficient" });
    const marks = [store.get(atoms.cardRejection("w2")), store.get(atoms.cardRejection("w1"))];
    snapshot({ ...bettingView, version: 4 });

    // Assert
    expect(marks[0]).not.toBeNull();
    expect(marks[1]).toBeNull();
    expect(store.get(atoms.cardRejection("w2"))).toBeNull();
  });

  it("ほかのタブで送った操作の却下では、この端末の返事待ちのチップを戻さない", () => {
    // Arrange
    const { store, sent, receive } = roomStore();
    store.set(atoms.placeBet, "w1");
    const mine = opIdOf(sent[0]);

    // Act
    receive({ type: "bet.rejected", opId: "other-tab", reason: "closed" });

    // Assert
    expect(store.get(atoms.returned)).toEqual([]);
    expect(store.get(atoms.pendingOps).map((op) => op.opId)).toEqual([mine]);
    expect(store.get(atoms.notice)).toBeNull();
  });

  it("却下の理由ごとに、違う知らせを出す", () => {
    // Arrange: 夏に自分のチップが1枚ある
    const reasons = ["insufficient", "closed", "notYours", "invalid"] as const;
    const texts = reasons.map((reason) => {
      const { store, sent, receive } = roomStore({ ...bettingView, bets: [chip("a", "m1", "w1", 10)] });
      store.set(atoms.undoLast);

      // Act
      receive({ type: "bet.rejected", opId: opIdOf(sent[0]), reason });
      return store.get(atoms.notice)?.text;
    });

    // Assert
    for (const text of texts) expect((text ?? "").length).toBeGreaterThan(0);
    expect(new Set(texts).size).toBe(reasons.length);
  });
});
