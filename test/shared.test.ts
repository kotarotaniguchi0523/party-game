import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";
import { boardOf, checkDataset } from "../src/shared/dataset";
import { payout, ranking, settleRound } from "../src/shared/payout";
import { DEMO_DATASET, DEMO_SONG } from "../src/shared/demo";
import { ClientMessageSchema, JoinRoomInputSchema, PassSchema } from "../src/shared/protocol";
import type { AdminAction, Bet } from "../src/shared/protocol";
import { CHIPS } from "../src/shared/rules";
import { artistA, artistB, sampleDatasets } from "./fixtures";

const issuesOf = (input: unknown) => {
  const result = checkDataset(input);
  return result.ok ? [] : result.issues;
};
const withSongs = (songs: unknown[]) => ({ ...artistA, songs });

describe("checkDataset", () => {
  it.for([artistA, artistB])("正しいデータセットはそのまま返す: $artist.id", (dataset) => {
    // Act
    const result = checkDataset(dataset);

    // Assert
    expect(result).toEqual({ ok: true, dataset });
  });

  it("本物のデータセット（src/data）は、どれも検査を通る", () => {
    // Arrange
    const sets = sampleDatasets();

    // Act
    const results = sets.map((each) => checkDataset(each));

    // Assert
    expect(results.length).toBeGreaterThan(0);
    expect(results.filter((result) => !result.ok)).toEqual([]);
  });

  it.for<{ name: string; input: unknown; issues: string[] }>([
    { name: "版", input: { ...artistA, schemaVersion: 2 }, issues: ["schemaVersion: 1 にしてください"] },
    { name: "ワードがない", input: { ...artistA, words: [] }, issues: ["words: 1つ以上必要です"] },
    { name: "曲がない", input: { ...artistA, songs: [] }, issues: ["songs: 1つ以上必要です"] },
    {
      name: "歌手",
      input: { ...artistA, artist: { id: "歌手", name: " " } },
      issues: ["artist.id: 半角の英数字、-、_ で40文字まで", "artist.name: 空にできません"],
    },
    {
      name: "空の盤面",
      input: withSongs([{ id: "s", title: "曲", answers: [], board: [] }]),
      issues: ["songs.0.board: 空にできません"],
    },
  ])("形の誤りは、どこが違うかを付けて返す: $name", ({ input, issues }) => {
    // Act
    const found = issuesOf(input);

    // Assert
    expect(found).toEqual(issues);
  });

  it.for<unknown>([null, "dataset", 42])("データセットでないものは、場所を「全体」とした誤りを1つ返す: %j", (input) => {
    // Act
    const found = issuesOf(input);

    // Assert
    expect(found).toEqual([expect.stringMatching(/^全体: /u)]);
  });

  it.for(["a", "A_1", "9", "a".repeat(40)])(
    "ID は半角の英数字で始まり、英数字と - と _ だけの40文字までなら通る: %s",
    (id) => {
      // Arrange: 本物のデータセットの歌手の ID だけを替える
      const [real] = sampleDatasets();
      const input = { ...real, artist: { ...real!.artist, id } };

      // Act
      const found = issuesOf(input);

      // Assert
      expect(found).toEqual([]);
    },
  );

  it.for(["-a", "_a", "a.b", "ab!", "a b", "a".repeat(41)])(
    "先頭が - か _ の ID、使えない文字のある ID、41文字以上の ID は断る: %s",
    (id) => {
      // Arrange
      const [real] = sampleDatasets();
      const input = { ...real, artist: { ...real!.artist, id } };

      // Act
      const found = issuesOf(input);

      // Assert
      expect(found).toEqual(["artist.id: 半角の英数字、-、_ で40文字まで"]);
    },
  );

  it("練習（デモ）のデータセットも、本番と同じ検査を通る", () => {
    // Act
    const result = checkDataset(DEMO_DATASET);

    // Assert
    expect(result).toEqual({ ok: true, dataset: DEMO_DATASET });
  });

  it.for<{ odds: unknown; issues: string[] }>([
    { odds: "2.2", issues: ["words.0.odds: 数にしてください"] },
    { odds: 1, issues: ["words.0.odds: 1より大きい数にしてください"] },
    { odds: 0.5, issues: ["words.0.odds: 1より大きい数にしてください"] },
    { odds: 2.25, issues: ["words.0.odds: 小数は1桁までです"] },
    { odds: 1.1, issues: [] },
    { odds: 2.2, issues: [] },
    { odds: 4.2, issues: [] },
    { odds: 14, issues: [] },
    { odds: 29.9, issues: [] },
  ])("オッズは1より大きい数で、小数1桁まで: $odds", ({ odds, issues }) => {
    // Arrange
    const input = { ...artistA, words: [{ id: "w", text: "夏", odds }], songs: [] };

    // Act
    const found = issuesOf(input).filter((issue) => issue.startsWith("words.0.odds"));

    // Assert
    expect(found).toEqual(issues);
  });

  it.for<{ name: string; input: unknown; issues: string[] }>([
    {
      name: "ワードの ID の重複",
      input: { ...artistA, words: [...artistA.words, { id: "a-sky", text: "そら", odds: 2 }] },
      issues: ["words: ID「a-sky」が重複しています"],
    },
    {
      name: "曲の ID の重複",
      input: withSongs([...artistA.songs, { id: "a1", title: "もう一度", answers: [] }]),
      issues: ["songs: ID「a1」が重複しています"],
    },
    {
      name: "答えの参照",
      input: withSongs([{ id: "s", title: "曲", answers: ["nope", "a-sky", "a-sky"] }]),
      issues: ["songs「s」.answers: 「nope」は words にありません", "songs「s」.answers: 「a-sky」が重複しています"],
    },
    {
      name: "盤面の参照",
      input: withSongs([{ id: "s", title: "曲", answers: [], board: ["a-sky", "nope", "a-sky"] }]),
      issues: ["songs「s」.board: 「nope」は words にありません", "songs「s」.board: 「a-sky」が重複しています"],
    },
    {
      name: "board に入っていない答え",
      input: withSongs([{ id: "s", title: "曲", answers: ["a-sky", "a-bike"], board: ["a-bike"] }]),
      issues: ["songs「s」.answers: 「a-sky」が board に入っていません"],
    },
  ])("ID の重複と、words や board にないワードの参照: $name", ({ input, issues }) => {
    // Act
    const found = issuesOf(input);

    // Assert
    expect(found).toEqual(issues);
  });
});

describe("boardOf", () => {
  it("board があればその単語だけを、ワード表の順に並べる", () => {
    // Arrange
    const song = { id: "s", title: "曲", answers: [], board: ["a-bike", "a-summer"] };

    // Act
    const board = boardOf(artistA, song);

    // Assert
    expect(board.map((w) => w.id)).toEqual(["a-summer", "a-bike"]);
  });

  it("練習の曲の答えは、どれも練習の盤面に並ぶ", () => {
    // Act
    const board = boardOf(DEMO_DATASET, DEMO_SONG).map((word) => word.id);

    // Assert
    expect(DEMO_SONG.answers).not.toEqual([]);
    expect(board).toEqual(expect.arrayContaining([...DEMO_SONG.answers]));
  });

  it("board がなければワード表全体", () => {
    // Act
    const board = boardOf(artistA, artistA.songs[1]!);

    // Assert
    expect(board).toBe(artistA.words);
  });
});

describe("payout", () => {
  it.for([
    { amount: 100, odds: 2.2, paid: 220 },
    { amount: 100, odds: 4.2, paid: 420 },
    { amount: 100, odds: 14, paid: 1400 },
    { amount: 10, odds: 1.1, paid: 11 },
  ])("賭けた額 × オッズ（賭けた分を含む）: $amount × $odds = $paid", ({ amount, odds, paid }) => {
    // Act
    const back = payout(amount, odds);

    // Assert
    expect(back).toBe(paid);
  });

  it.for(CHIPS)("どの小数1桁のオッズでも、チップ %i 枚ぶんの払い戻しは整数で、端数を出さない", (chip) => {
    // Arrange
    const odds = Array.from({ length: 1000 - 11 + 1 }, (_, i) => (i + 11) / 10);

    // Act
    const paid = odds.map((each) => [payout(chip, each), payout(chip * 7, each)] as const);

    // Assert
    expect(paid.filter(([single]) => !Number.isInteger(single))).toEqual([]);
    expect(paid.map(([, seven]) => seven)).toEqual(odds.map((each) => (chip * 7 * Math.round(each * 10)) / 10));
  });
});

describe("settleRound", () => {
  const bet = (teamId: string, wordId: string, amount: number): Bet => ({
    opId: `${teamId}:${wordId}:${amount}`,
    memberId: teamId,
    teamId,
    wordId,
    amount,
  });

  it("当たりは別々に計算して足し、外れは失う。賭けていないチームは出さない", () => {
    // Arrange: 曲A1 は夏と自転車が当たり
    const bets = [
      bet("t1", "a-summer", 100),
      bet("t1", "a-bike", 10),
      bet("t1", "a-tears", 50),
      bet("t2", "a-tears", 500),
    ];

    // Act
    const result = settleRound(bets, artistA, artistA.songs[0]!);

    // Assert
    expect(result).toEqual({
      answers: ["a-summer", "a-bike"],
      payouts: { t1: 220 + 140, t2: 0 },
      deltas: { t1: 220 + 140 - 160, t2: -500 },
    });
  });

  it("賭けがなければ空", () => {
    // Act
    const result = settleRound([], artistB, artistB.songs[1]!);

    // Assert
    expect(result).toEqual({ answers: [], payouts: {}, deltas: {} });
  });
});

describe("ranking", () => {
  it("残高の多い順。同じ残高は同じ順位で、次は人数分飛ばす。渡した並びは変えない", () => {
    // Arrange
    const teams = [
      { id: "a", name: "A", coins: 500 },
      { id: "b", name: "B", coins: 1200 },
      { id: "c", name: "C", coins: 1200 },
      { id: "d", name: "D", coins: 0 },
      { id: "e", name: "E", coins: 500 },
    ];

    // Act
    const ranked = ranking(teams);

    // Assert
    expect(ranked.map(({ team, rank }) => [team.id, rank])).toEqual([
      ["b", 1],
      ["c", 1],
      ["a", 3],
      ["e", 3],
      ["d", 5],
    ]);
    expect(teams.map((t) => t.id)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("チームがなければ空", () => {
    // Act
    const ranked = ranking([]);

    // Assert
    expect(ranked).toEqual([]);
  });
});

describe("ニックネームの検査（入口）", () => {
  it.for([
    { nickname: "  たろう ", output: { code: "1234", nickname: "たろう", teamId: "t1" } },
    { nickname: "   ", output: undefined },
    { nickname: "1234567890123", output: undefined },
  ])("参加のときは前後の空白を落とし、空白だけの名前と長すぎる名前は断る: 「$nickname」", ({ nickname, output }) => {
    // Act
    const result = v.safeParse(JoinRoomInputSchema, { code: "1234", nickname, teamId: "t1" });

    // Assert
    expect(result.success ? result.output : undefined).toEqual(output);
  });

  it.for([
    { nickname: " はなこ  ", output: { type: "member.update", nickname: "はなこ" } },
    { nickname: "   ", output: undefined },
  ])("変えるときも前後の空白を落とし、空白だけの名前は断る: 「$nickname」", ({ nickname, output }) => {
    // Act
    const result = v.safeParse(ClientMessageSchema, { type: "member.update", nickname });

    // Assert
    expect(result.success ? result.output : undefined).toEqual(output);
  });
});

describe("端末から届くメッセージの形（ClientMessageSchema）", () => {
  // ルームの WebSocket は、ルームに通す前にこの形で確かめる（src/server/room.server.ts）。断っても output は入るので、success も見る
  const parse = (message: unknown) => v.safeParse(ClientMessageSchema, message);
  const [real] = sampleDatasets();

  it.for<AdminAction>([
    { kind: "updateSettings", settings: { songCount: 5 } },
    { kind: "addTeam" },
    { kind: "startGame" },
    { kind: "changeArtist", artistId: real!.artist.id },
    { kind: "showTitle", songId: real!.songs[0]!.id },
    { kind: "betStart" },
    { kind: "abort" },
    { kind: "reveal" },
    { kind: "undo" },
    { kind: "nextSong", songId: artistA.songs[1]!.id },
    { kind: "final" },
    { kind: "end" },
    { kind: "playAgain" },
    { kind: "close" },
    { kind: "demoStart" },
    { kind: "demoReveal" },
    { kind: "demoRetry" },
    { kind: "demoEnd" },
    { kind: "syncStart" },
    { kind: "syncAdjust", deltaMs: -5000 },
    { kind: "syncAdjust", deltaMs: -1000 },
    { kind: "syncAdjust", deltaMs: 1000 },
    { kind: "syncAdjust", deltaMs: 5000 },
    { kind: "syncReset" },
    { kind: "manualGlow", wordId: real!.words[0]!.id },
    { kind: "syncEnd" },
  ])("司会者の操作は、版番号を付ければそのまま通る: $kind", (action) => {
    // Arrange
    const message = { type: "admin", expectedVersion: 3, action };

    // Act
    const result = parse(message);

    // Assert
    expect(result).toMatchObject({ success: true, output: message });
  });

  it.for<{ name: string; action: unknown }>([
    { name: "歌手を選ぶのに歌手がない", action: { kind: "changeArtist" } },
    { name: "曲名を出すのに曲がない", action: { kind: "showTitle" } },
    { name: "次の曲に曲がない", action: { kind: "nextSong" } },
    { name: "設定の選択肢にない曲数", action: { kind: "updateSettings", settings: { songCount: 7 } } },
    { name: "±1秒・±5秒でない補正（F25）", action: { kind: "syncAdjust", deltaMs: 2000 } },
    { name: "幅のない補正", action: { kind: "syncAdjust" } },
    { name: "ワードのない手動発光", action: { kind: "manualGlow" } },
    { name: "知らない操作", action: { kind: "openDoor" } },
    { name: "空の操作名", action: { kind: "" } },
  ])("司会者の操作で、要る項目がないもの、選択肢にない値、知らない操作は断る: $name", ({ action }) => {
    // Act
    const result = parse({ type: "admin", expectedVersion: 3, action });

    // Assert
    expect(result.success).toBe(false);
  });

  it.for([
    { type: "bet.place", opId: "op1", wordId: real!.words[0]!.id, amount: 100 },
    { type: "bet.undo", opId: "op2", target: "op1" },
  ])("チップを置く（操作番号、ワード、額）と外す（操作番号、外すチップ）は通る: $type", (message) => {
    // Act
    const result = parse(message);

    // Assert
    expect(result).toMatchObject({ success: true, output: message });
  });

  it.for<{ name: string; message: unknown }>([
    { name: "チップにない額", message: { type: "bet.place", opId: "op1", wordId: real!.words[0]!.id, amount: 30 } },
    { name: "空の種類", message: { type: "", opId: "op1", target: "op0" } },
    { name: "種類がない", message: { opId: "op1", target: "op0" } },
  ])("チップにない額と、種類のないメッセージは断る: $name", ({ message }) => {
    // Act
    const result = parse(message);

    // Assert
    expect(result.success).toBe(false);
  });
});

describe("参加証の形（PassSchema）", () => {
  it("部屋番号、メンバーの ID、合言葉がそろっていれば通る", () => {
    // Arrange
    const pass = { code: "0421", memberId: "m1", token: "secret" };

    // Act
    const result = v.safeParse(PassSchema, pass);

    // Assert
    expect(result).toMatchObject({ success: true, output: pass });
  });

  it.for<Record<string, string>>([
    { code: "0421", memberId: "m1" },
    { code: "0421", token: "secret" },
    { memberId: "m1", token: "secret" },
    { code: "0421", memberId: "", token: "secret" },
    { code: "421", memberId: "m1", token: "secret" },
  ])("どれかが欠けたもの、空のもの、部屋番号が4桁でないものは断る: %j", (pass) => {
    // Act
    const result = v.safeParse(PassSchema, pass);

    // Assert
    expect(result.success).toBe(false);
  });
});
