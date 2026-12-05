import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";
import { boardOf, checkDataset } from "../src/shared/dataset";
import { payout, ranking, settleRound } from "../src/shared/payout";
import { ClientMessageSchema, JoinRoomInputSchema, type Bet } from "../src/shared/protocol";
import { CHIPS } from "../src/shared/rules";
import { artistA, artistB } from "./fixtures";

const issuesOf = (input: unknown) => {
  const result = checkDataset(input);
  return result.ok ? [] : result.issues;
};
const withSongs = (songs: unknown[]) => ({ ...artistA, songs });

describe("checkDataset", () => {
  it("正しいデータセットはそのまま返す", () => {
    expect(checkDataset(artistA)).toEqual({ ok: true, dataset: artistA });
    expect(checkDataset(artistB).ok).toBe(true);
  });

  it("形の誤りは、どこが違うかを付けて返す", () => {
    expect(issuesOf({ ...artistA, schemaVersion: 2 })).toEqual(["schemaVersion: 1 にしてください"]);
    expect(issuesOf({ ...artistA, words: [] })).toEqual(["words: 1つ以上必要です"]);
    expect(issuesOf({ ...artistA, songs: [] })).toEqual(["songs: 1つ以上必要です"]);
    expect(issuesOf({ ...artistA, artist: { id: "歌手", name: " " } })).toEqual([
      "artist.id: 半角の英数字、-、_ で40文字まで",
      "artist.name: 空にできません",
    ]);
    expect(issuesOf(withSongs([{ id: "s", title: "曲", answers: [], board: [] }]))).toEqual([
      "songs.0.board: 空にできません",
    ]);
    expect(issuesOf(null)).toHaveLength(1);
  });

  it("オッズは1より大きい数で、小数1桁まで", () => {
    const words = (odds: unknown) => ({ ...artistA, words: [{ id: "w", text: "夏", odds }], songs: [] });
    const oddsIssues = (odds: unknown) => issuesOf(words(odds)).filter((issue) => issue.startsWith("words.0.odds"));
    expect(oddsIssues("2.2")).toEqual(["words.0.odds: 数にしてください"]);
    expect(oddsIssues(1)).toEqual(["words.0.odds: 1より大きい数にしてください"]);
    expect(oddsIssues(0.5)).toEqual(["words.0.odds: 1より大きい数にしてください"]);
    expect(oddsIssues(2.25)).toEqual(["words.0.odds: 小数は1桁までです"]);
    for (const odds of [1.1, 2.2, 4.2, 14, 29.9]) expect(oddsIssues(odds)).toEqual([]);
  });

  it("ID の重複と、words にないワードの参照", () => {
    expect(issuesOf({ ...artistA, words: [...artistA.words, { id: "a-sky", text: "そら", odds: 2 }] })).toEqual([
      "words: ID「a-sky」が重複しています",
    ]);
    expect(issuesOf(withSongs([...artistA.songs, { id: "a1", title: "もう一度", answers: [] }]))).toEqual([
      "songs: ID「a1」が重複しています",
    ]);
    expect(issuesOf(withSongs([{ id: "s", title: "曲", answers: ["nope", "a-sky", "a-sky"] }]))).toEqual([
      "songs「s」.answers: 「nope」は words にありません",
      "songs「s」.answers: 「a-sky」が重複しています",
    ]);
    expect(issuesOf(withSongs([{ id: "s", title: "曲", answers: [], board: ["a-sky", "nope", "a-sky"] }]))).toEqual([
      "songs「s」.board: 「nope」は words にありません",
      "songs「s」.board: 「a-sky」が重複しています",
    ]);
  });

  it("board があるときは answers が board に入っていること", () => {
    expect(issuesOf(withSongs([{ id: "s", title: "曲", answers: ["a-sky", "a-bike"], board: ["a-bike"] }]))).toEqual([
      "songs「s」.answers: 「a-sky」が board に入っていません",
    ]);
  });
});

describe("boardOf", () => {
  it("board があればその単語だけを、ワード表の順に並べる", () => {
    const song = { id: "s", title: "曲", answers: [], board: ["a-bike", "a-summer"] };
    expect(boardOf(artistA, song).map((w) => w.id)).toEqual(["a-summer", "a-bike"]);
  });

  it("board がなければワード表全体", () => {
    expect(boardOf(artistA, artistA.songs[1]!)).toBe(artistA.words);
  });
});

describe("payout", () => {
  it("賭けた額 × オッズ（賭けた分を含む）", () => {
    expect(payout(100, 2.2)).toBe(220);
    expect(payout(100, 4.2)).toBe(420);
    expect(payout(100, 14)).toBe(1400);
    expect(payout(10, 1.1)).toBe(11);
  });

  it("どのチップと小数1桁のオッズの組み合わせでも整数になる", () => {
    for (const chip of CHIPS) {
      for (let tenths = 11; tenths <= 1000; tenths++) {
        const odds = tenths / 10;
        expect(Number.isInteger(payout(chip, odds)), `${chip} × ${odds}`).toBe(true);
        expect(payout(chip * 7, odds)).toBe((chip * 7 * tenths) / 10);
      }
    }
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
    const song = artistA.songs[0]!; // 夏と自転車が当たり
    const result = settleRound(
      [bet("t1", "a-summer", 100), bet("t1", "a-bike", 10), bet("t1", "a-tears", 50), bet("t2", "a-tears", 500)],
      artistA,
      song,
    );
    expect(result).toEqual({
      answers: ["a-summer", "a-bike"],
      payouts: { t1: 220 + 140, t2: 0 },
      deltas: { t1: 220 + 140 - 160, t2: -500 },
    });
  });

  it("賭けがなければ空", () => {
    expect(settleRound([], artistB, artistB.songs[1]!)).toEqual({ answers: [], payouts: {}, deltas: {} });
  });
});

describe("ranking", () => {
  it("残高の多い順。同じ残高は同じ順位で、次は人数分飛ばす", () => {
    const teams = [
      { id: "a", name: "A", coins: 500 },
      { id: "b", name: "B", coins: 1200 },
      { id: "c", name: "C", coins: 1200 },
      { id: "d", name: "D", coins: 0 },
      { id: "e", name: "E", coins: 500 },
    ];
    expect(ranking(teams).map(({ team, rank }) => [team.id, rank])).toEqual([
      ["b", 1],
      ["c", 1],
      ["a", 3],
      ["e", 3],
      ["d", 5],
    ]);
    expect(teams.map((t) => t.id)).toEqual(["a", "b", "c", "d", "e"]);
    expect(ranking([])).toEqual([]);
  });
});

describe("ニックネームの検査（入口）", () => {
  it("参加のときも変えるときも、前後の空白を落とし、空白だけの名前は断る", () => {
    const join = (nickname: string) => v.safeParse(JoinRoomInputSchema, { code: "1234", nickname, teamId: "t1" });
    expect(join("  たろう ").output).toEqual({ code: "1234", nickname: "たろう", teamId: "t1" });
    expect(join("   ").success).toBe(false);
    expect(join("1234567890123").success).toBe(false);

    const update = (nickname: string) => v.safeParse(ClientMessageSchema, { type: "member.update", nickname });
    expect(update(" はなこ  ").output).toEqual({ type: "member.update", nickname: "はなこ" });
    expect(update("   ").success).toBe(false);
  });
});
