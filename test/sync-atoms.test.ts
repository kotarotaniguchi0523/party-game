/**
 * 歌唱中の端末の状態（atoms.cardGlow、atoms.titleOpen）とカードの読み上げ。本物の RoomCore で同期を進め、
 * 偽の WebSocket（FakeNetwork）と偽の時計（FakeTicker）で本物の store につなぐ。曲A1 のタイムラインは、
 * 3秒に「夏」と「自転車」、12秒に「夏」の2回目（test/datasets.ts）。
 */
import { describe, expect, it } from "vite-plus/test";
import * as atoms from "../src/client/atoms";
import { cardGlowOf, keptGlow } from "../src/client/view-update";
import { cardLabel } from "../src/components/card-label";
import { DEMO_SONG } from "../src/shared/demo";
import { serverTime } from "../src/shared/protocol";
import type { ServerMessage } from "../src/shared/protocol";
import { GLOW_LEAD_MS, GLOW_MS } from "../src/shared/rules";
import { bettingRoom, FakeNetwork, lobbyRoom, lockedRoom, revealedRoom, startedRoom, Terminal } from "./fixtures";
import { FakeTicker } from "./fakes";
import { covers } from "./requirements";

/** 締め切った曲A1 で同期を始めたルーム。`join` は端末の時計を偽物にしてつなぎ、`pass` はルームと端末の時計を進める。 */
function singingRoom() {
  const room = lockedRoom();
  const network = new FakeNetwork(room);
  const tickers: FakeTicker[] = [];
  const join = (memberId: string) => {
    const ticker = new FakeTicker(5000);
    const terminal = new Terminal(network, memberId);
    terminal.store.set(atoms.clock, ticker);
    network.terminals.push(terminal);
    tickers.push(ticker);
    terminal.reconnect();
    return terminal;
  };
  /** 時計を `ms` 進める。そのあいだに来たアラーム（発光の知らせ）は、来た時刻に届ける。 */
  const pass = (ms: number) => {
    const end = room.clock.now + ms;
    for (;;) {
      const alarm = room.core.alarmAt();
      const next = alarm !== null && alarm <= end ? alarm : end;
      for (const ticker of tickers) ticker.advance(next - room.clock.now);
      room.clock.now = next;
      if (next !== alarm) break;
      network.deliver(room.core.deadline());
    }
  };
  const alice = join(room.alice);
  network.go(room.alice, { kind: "syncStart" });
  return { room, network, alice, join, pass };
}

const glowOf = (terminal: Terminal, wordId: string) => terminal.store.get(atoms.cardGlow(wordId));
/** 端末のカードの発光の ID（サーバーの ID に同期の時刻を添えたもの）。 */
const glowId = (terminal: Terminal, id: string) => `${id}@${terminal.store.get(atoms.sync)!.startedAt}locked`;

describe("歌唱中のカードの発光と回数", () => {
  it("歌われたカードは、光り始める時刻に発光が届き、回数は1。歌われていないカードは null", covers("F26"), () => {
    // Arrange
    const { alice, pass } = singingRoom();

    // Act: 3秒の出現は、2秒前（1秒）に届く
    pass(3000 - GLOW_LEAD_MS);

    // Assert
    expect(glowOf(alice, "a-summer")).toEqual({ id: glowId(alice, "o0"), count: 1, delayMs: 0 });
    expect(glowOf(alice, "a-bike")).toEqual({ id: glowId(alice, "o1"), count: 1, delayMs: 0 });
    expect(glowOf(alice, "a-tears")).toBeNull();
  });

  it("同じワードがまた歌われると、新しい発光に替わり（光り方を頭から流す）、回数が増える", covers("F26"), () => {
    // Arrange
    const { alice, pass } = singingRoom();
    pass(3000 - GLOW_LEAD_MS);

    // Act: 12秒に「夏」の2回目
    pass(9000);

    // Assert
    expect(glowOf(alice, "a-summer")).toEqual({ id: glowId(alice, "o2"), count: 2, delayMs: 0 });
    expect(glowOf(alice, "a-bike")).toMatchObject({ id: glowId(alice, "o1"), count: 1 });
  });

  it("司会者の手動発光も回数に数え、歌われた時刻のあとなら新しい発光に替わる", covers("F26", "F27"), () => {
    // Arrange: 3秒の出現を過ぎてから
    const { room, network, alice, pass } = singingRoom();
    pass(3500);
    const first = glowOf(alice, "a-bike")!;

    // Act
    network.go(room.alice, { kind: "manualGlow", wordId: "a-bike" });

    // Assert
    const second = glowOf(alice, "a-bike")!;

    expect(second.count).toBe(2);
    expect(second.id).not.toBe(first.id);
  });

  it(
    "歌われる前の光り始め（2秒）のうちに手動発光しても、回数だけ増やし、光り方は止めない",
    covers("F26", "F27"),
    () => {
      // Arrange: 3秒の出現が光り始めたところ
      const { room, network, alice, pass } = singingRoom();
      pass(3000 - GLOW_LEAD_MS);
      const first = glowOf(alice, "a-bike")!;

      // Act
      pass(500);
      network.go(room.alice, { kind: "manualGlow", wordId: "a-bike" });

      // Assert
      expect(glowOf(alice, "a-bike")).toEqual({ ...first, count: 2 });
    },
  );

  it("光っているあいだ時計が進んでも、同じ発光の差は数え直さない（光り方を先へ飛ばさない）", () => {
    // Arrange
    const { room, network, alice, pass } = singingRoom();
    pass(3000 - GLOW_LEAD_MS);
    const before = glowOf(alice, "a-summer");

    // Act: 1.5秒あとに、ほかのカードの発光で新しい局面が届く
    pass(1500);
    network.go(room.alice, { kind: "manualGlow", wordId: "a-tears" });

    // Assert
    expect(glowOf(alice, "a-tears")).toMatchObject({ count: 1 });
    expect(glowOf(alice, "a-summer")).toBe(before);
  });

  it("歌唱中でも結果でもなければ（同期の前、同期せずに開示したあと）発光はない", () => {
    // Arrange
    const locked = lockedRoom();
    const revealed = revealedRoom();

    // Act
    const before = new FakeNetwork(locked).connect(locked.alice);
    const after = new FakeNetwork(revealed).connect(revealed.alice);

    // Assert
    expect(glowOf(before, "a-summer")).toBeNull();
    expect(glowOf(after, "a-summer")).toBeNull();
  });
});

describe("結果の画面", () => {
  it("歌唱中に開示したら、歌われたカードは的中済みの印と回数を残す", covers("F26"), () => {
    // Arrange: 「夏」の2回目まで歌う
    const { alice, network, room, pass } = singingRoom();
    pass(12_000);
    const sung = glowOf(alice, "a-summer");

    // Act
    network.go(room.alice, { kind: "reveal" });

    // Assert
    expect(alice.store.get(atoms.stage)).toBe("revealed");
    expect(sung).toMatchObject({ count: 2 });
    expect(glowOf(alice, "a-summer")).toMatchObject({ count: 2 });
    expect(glowOf(alice, "a-tears")).toBeNull();
  });

  it("開示を取り消して歌唱に戻っても、過ぎた光り方は流し直さない", covers("F29"), () => {
    // Arrange: 「夏」の1回目が歌われてから開示し、しばらく結果を見る
    const { alice, network, room, pass } = singingRoom();
    pass(3000 - GLOW_LEAD_MS);

    expect(glowOf(alice, "a-summer")).toMatchObject({ count: 1, delayMs: 0 });

    pass(GLOW_LEAD_MS);
    network.go(room.alice, { kind: "reveal" });
    glowOf(alice, "a-summer");
    pass(GLOW_MS);

    // Act
    network.go(room.alice, { kind: "undo" });

    // Assert
    expect(glowOf(alice, "a-summer")!.delayMs).toBeLessThanOrEqual(-GLOW_MS);
  });
});

describe("歌われる前の開示", () => {
  it("光り始めた2秒のあいだに開示したら、そのカードは結果で歌われた印も回数も出さない", covers("F26"), () => {
    // Arrange: 「夏」の1回目が光り始めた
    const { alice, network, room, pass } = singingRoom();
    pass(3000 - GLOW_LEAD_MS);
    const early = glowOf(alice, "a-summer");

    // Act
    network.go(room.alice, { kind: "reveal" });

    // Assert
    expect(early).toMatchObject({ count: 1 });
    expect(glowOf(alice, "a-summer")).toBeNull();
  });
});

describe("同じ発光が重ねて届く", () => {
  it("同じ ID の発光が2つ載った局面でも、回数は増えず、光り方も始め直さない", covers("例外58"), () => {
    // Arrange
    const { room, alice, pass } = singingRoom();
    pass(3000 - GLOW_LEAD_MS);
    const before = glowOf(alice, "a-summer");
    const snapshot = structuredClone(room.core.snapshot()) as Extract<ServerMessage, { type: "room.snapshot" }>;
    const { glows } = snapshot.view.sync!;
    glows.push(glows.find((glow) => glow.wordId === "a-summer")!);

    // Act
    pass(500);
    alice.receive(JSON.stringify(snapshot));

    // Assert
    expect(glowOf(alice, "a-summer")).toBe(before);
  });

  it("つなぎ直して同じ発光がまた届いても、回数は増えず、光り方も始め直さない", covers("例外58"), () => {
    // Arrange
    const { alice, pass } = singingRoom();
    pass(3000 - GLOW_LEAD_MS);
    const before = glowOf(alice, "a-summer");
    pass(500);

    // Act
    alice.drop();
    alice.reconnect();

    // Assert
    expect(glowOf(alice, "a-summer")).toBe(before);
    expect(before).toMatchObject({ count: 1, delayMs: 0 });
  });
});

describe("曲をまたいで同じ発光の ID が届く", () => {
  it(
    "前の曲の歌唱中に切れて、次の曲の歌唱中につなぎ直しても、新しい発光として頭から光らせる",
    covers("例外57", "例外58"),
    () => {
      // Arrange: サーバーの ID は曲ごとに o0 から数えるので、2曲で同じ ID とワードが並びうる
      const glows = [{ id: "o0", wordId: "a-summer", at: serverTime(3000) }];
      const sync = { offsetMs: 0, durationMs: 30_000, ended: false, glows };

      // Act
      const first = cardGlowOf({ ...sync, startedAt: serverTime(0) }, "a-summer", 1000, "locked");
      const next = cardGlowOf({ ...sync, startedAt: serverTime(60_000) }, "a-summer", 1000, "locked");

      // Assert
      expect(first?.id).not.toBe(next?.id);
      expect(keptGlow(next, first)).toBe(next);
    },
  );
});

describe("歌唱中につなぐ（つなぎ直す）", () => {
  it("まだ光る時間のうちの発光は、過ぎた分だけ負の差で届き、残りだけを流す", covers("F29", "例外57"), () => {
    // Arrange: 「夏」が光り始めて 3秒たった
    const { room, join, pass } = singingRoom();
    pass(3000 - GLOW_LEAD_MS + 3000);

    // Act
    const bob = join(room.bob);

    // Assert
    const glow = glowOf(bob, "a-summer");

    expect(glow).toEqual({ id: glowId(bob, "o0"), count: 1, delayMs: -3000 });
    expect(glow?.delayMs).toBeGreaterThan(-GLOW_MS);
  });

  it(
    "光り終えた発光は、的中済みの印と回数だけが戻り、光り方は流し直さない（差が光る長さより前）",
    covers("F29", "例外57"),
    () => {
      // Arrange: 「夏」の2回目（12秒）が光り始めて 10秒、「自転車」（3秒）からは 19秒たった
      const { room, join, pass } = singingRoom();
      pass(12_000 - GLOW_LEAD_MS + 10_000);

      // Act
      const bob = join(room.bob);

      // Assert
      expect(glowOf(bob, "a-summer")).toEqual({ id: glowId(bob, "o2"), count: 2, delayMs: -10_000 });
      expect(glowOf(bob, "a-bike")).toEqual({ id: glowId(bob, "o1"), count: 1, delayMs: -19_000 });
      expect(glowOf(bob, "a-summer")!.delayMs).toBeLessThanOrEqual(-GLOW_MS);
      expect(glowOf(bob, "a-tears")).toBeNull();
    },
  );
});

describe("カードの読み上げ", () => {
  const word = { text: "夏", odds: 2.2 };

  it.for([
    { name: "賭けも発光もない", total: 0, sung: 0, label: "夏 2.2倍" },
    { name: "賭けがある", total: 150, sung: 0, label: "夏 2.2倍、賭け 150枚" },
    { name: "歌われた回数を読む", total: 0, sung: 2, label: "夏 2.2倍、2回歌われました" },
    { name: "賭けのあとに回数を読む", total: 100, sung: 1, label: "夏 2.2倍、賭け 100枚、1回歌われました" },
  ])("$name", covers("F26"), ({ total, sung, label }) => {
    // Act
    const text = cardLabel(word, total, sung);

    // Assert
    expect(text).toBe(label);
  });
});

describe("盤面の見出し（12/10 指示書 7: 曲名は締め切りのあと）", () => {
  // 見出しの下の文は要件定義書の決定（12/11）の言葉どおり
  const hidden = { title: "歌手A", sub: "曲名はBET締め切り後に公開", hidden: true };
  const shown = { title: "曲A1", sub: "歌手A", hidden: false };

  it.for([
    { name: "盤面を出した（BETスタートの前）は歌手名だけ", room: () => stagedRoom(), heading: hidden },
    { name: "BET受付中は歌手名だけ", room: () => bettingRoom(), heading: hidden },
    { name: "締め切ったあとは曲名と歌手名", room: () => lockedRoom(), heading: shown },
    { name: "開示のあとは曲名と歌手名", room: () => revealedRoom(), heading: shown },
  ])("$name", ({ room, heading }) => {
    // Arrange
    const seated = room();
    const network = new FakeNetwork(seated);

    // Act
    const { store } = network.connect(seated.alice);

    // Assert
    expect(store.get(atoms.heading)).toEqual(heading);
  });

  it("デモの練習では、練習の曲名を出す", () => {
    // Arrange
    const room = lobbyRoom();
    room.go({ kind: "demoStart" });
    const network = new FakeNetwork(room);

    // Act
    const { store } = network.connect(room.alice);

    // Assert
    expect(store.get(atoms.stage)).toBe("practicing");
    expect(store.get(atoms.heading).title).toBe(DEMO_SONG.title);
  });
});

describe("司会者の歌唱中の操作（S5）", () => {
  it("曲の位置は補正を足した秒で、0 より前は 0。同期を終えたら数えない", covers("F25", "F28"), () => {
    // Arrange: 始めてすぐ -5秒の補正
    const { alice, network, room, pass } = singingRoom();
    network.go(room.alice, { kind: "syncAdjust", deltaMs: -5000 });
    const early = alice.store.get(atoms.songSeconds);

    // Act
    pass(20_000);
    const later = alice.store.get(atoms.songSeconds);
    network.go(room.alice, { kind: "syncEnd" });

    // Assert
    expect([early, later, alice.store.get(atoms.songSeconds)]).toEqual([0, 15, null]);
  });

  it("手動発光のワードを選んでいるときに開示して取り消しても、選ぶのは続けない", covers("F27"), () => {
    // Arrange
    const { alice, network, room } = singingRoom();
    alice.store.set(atoms.glowPicking, true);
    network.go(room.alice, { kind: "reveal" });

    // Act
    network.go(room.alice, { kind: "undo" });

    // Assert
    expect(alice.store.get(atoms.singing)).toBe(true);
    expect(alice.store.get(atoms.glowPicking)).toBe(false);
  });

  it("中断して同じ曲を歌い直したら、手動発光のワード選びは続けない", covers("F27"), () => {
    // Arrange
    const { alice, network, room, pass } = singingRoom();
    alice.store.set(atoms.glowPicking, true);
    const picking = alice.store.get(atoms.glowPicking);

    // Act: 中断して、もう一度 BETスタートから締めて同期を始める
    network.go(room.alice, { kind: "abort" });
    network.go(room.alice, { kind: "betStart" });
    pass(60_000);
    network.go(room.alice, { kind: "syncStart" });

    // Assert
    expect(picking).toBe(true);
    expect(alice.store.get(atoms.stage)).toBe("locked");
    expect(alice.store.get(atoms.glowPicking)).toBe(false);
  });
});

describe("手動発光のワード選び（F27）", () => {
  it("選んでいるあいだだけカードのタップで光らせ、送った返事を待つあいだはタップできない", covers("F27"), () => {
    // Arrange
    const { alice } = singingRoom();
    const before = alice.store.get(atoms.glowTap);
    alice.store.set(atoms.glowPicking, true);
    const picking = alice.store.get(atoms.glowTap);

    // Act
    alice.store.set(atoms.requestAdmin, { kind: "manualGlow", wordId: "a-tears" });

    // Assert
    expect([before, picking]).toEqual([null, true]);
    expect(alice.store.get(atoms.adminBusy)).toBe(true);
    expect(alice.store.get(atoms.glowTap)).toBe(false);
  });

  it("司会者でない人は、選ぶ状態にできない", covers("F27"), () => {
    // Arrange
    const { room, join } = singingRoom();
    const bob = join(room.bob);

    // Act
    bob.store.set(atoms.glowPicking, true);

    // Assert
    expect(bob.store.get(atoms.singing)).toBe(true);
    expect(bob.store.get(atoms.glowPicking)).toBe(false);
  });

  it("開示のあとは選べず、やめると選ぶのをやめる", covers("F27"), () => {
    // Arrange
    const { alice, network, room } = singingRoom();
    alice.store.set(atoms.glowPicking, true);
    const picking = alice.store.get(atoms.glowPicking);

    // Act
    alice.store.set(atoms.glowPicking, false);
    const stopped = alice.store.get(atoms.glowPicking);
    network.go(room.alice, { kind: "reveal" });
    alice.store.set(atoms.glowPicking, true);

    // Assert
    expect([picking, stopped]).toEqual([true, false]);
    expect(alice.store.get(atoms.singing)).toBe(false);
    expect(alice.store.get(atoms.glowPicking)).toBe(false);
  });

  it("選んでいるあいだに発光が届いても、選ぶのは続ける", covers("F27"), () => {
    // Arrange
    const { alice, pass } = singingRoom();
    alice.store.set(atoms.glowPicking, true);

    // Act: 「夏」の1回目が届く
    pass(3000 - GLOW_LEAD_MS);

    // Assert
    expect(glowOf(alice, "a-summer")).not.toBeNull();
    expect(alice.store.get(atoms.glowPicking)).toBe(true);
  });
});

describe("歌唱のあとのデモ", () => {
  it("開示のあとにデモを開いたら、練習の盤面には歌われた印を出さない", covers("F26"), () => {
    // Arrange
    const { alice, network, room, pass } = singingRoom();
    pass(12_000);
    network.go(room.alice, { kind: "reveal" });

    // Act
    network.go(room.alice, { kind: "demoStart" });

    // Assert
    expect(alice.store.get(atoms.stage)).toBe("practicing");
    expect(glowOf(alice, "a-summer")).toBeNull();
  });
});

describe("曲の位置の表示（S5）", () => {
  it("発光が届かないあいだも、時計に合わせて秒を進める", covers("S5"), () => {
    // Arrange: 1回目の出現（1秒に届く）と2回目（10秒に届く）のあいだを見る
    const { alice, pass } = singingRoom();
    const seen: (number | null)[] = [];
    const stop = alice.store.sub(atoms.songSeconds, () => {
      seen.push(alice.store.get(atoms.songSeconds));
    });

    // Act
    pass(6000);
    stop();

    // Assert
    expect(alice.store.get(atoms.songSeconds)).toBe(6);
    expect(seen).toContain(5);
  });
});

/** 曲A1 の盤面を出して、BETスタートを押す前。 */
function stagedRoom() {
  const room = startedRoom();
  room.go({ kind: "showTitle", songId: "a1" });
  return room;
}
