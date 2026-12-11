/**
 * 曲のタイムラインの検査（F23）と、12/11 の3曲のデータ（src/data の3つ）が盤面の設計（F8、12/10 盤面指示書、
 * 12/11 追加決定）どおりかを確かめる。期待の表は指示書と決定から書き写したもので、データから作らない。
 * データは、ビルドと同じ読み込みと検査（scripts/datasets.ts の loadDatasets）で読む。歌詞は持たない。
 */
import { describe, expect, it } from "vite-plus/test";
import { checkDataset, datasetOf, karaokeBoardIssues, withoutAnswers } from "../src/shared/dataset";
import type { Dataset } from "../src/shared/dataset";
import { artistA, sampleDatasets } from "./datasets";
import { covers } from "./requirements";

const issuesOf = (input: unknown) => {
  const result = checkDataset(input);
  return result.ok ? [] : result.issues;
};

describe("タイムラインの検査（F23）", () => {
  type Occurrence = { wordId: string; atMs: number };
  /** 曲A1（答えは「夏」と「自転車」、盤面は「夏」「涙」「自転車」）のタイムラインを差し替えたデータセット。 */
  const withTimeline = (
    timeline: { durationMs: unknown; occurrences: unknown[] },
    answers = ["a-summer", "a-bike"],
  ) => ({
    ...artistA,
    songs: [{ id: "a1", title: "曲A1", answers, board: ["a-summer", "a-tears", "a-bike"], timeline }],
  });
  const sung = (...occurrences: Occurrence[]) => ({ durationMs: 30_000, occurrences });

  it("答えのワードがどれも1回以上歌われ、歌われるワードがどれも答えなら通る", covers("F23"), () => {
    // Arrange
    const input = withTimeline(
      sung({ wordId: "a-summer", atMs: 0 }, { wordId: "a-bike", atMs: 3000 }, { wordId: "a-summer", atMs: 30_000 }),
    );

    // Act
    const result = checkDataset(input);

    // Assert
    expect(result).toEqual({ ok: true, dataset: input });
  });

  it.for<{ name: string; input: unknown; issues: string[] }>([
    {
      name: "答えのワードに出現がない",
      input: withTimeline(sung({ wordId: "a-summer", atMs: 3000 })),
      issues: ["songs「a1」.timeline: 答えの「a-bike」に出現がありません"],
    },
    {
      name: "出現のあるワードが答えにない",
      input: withTimeline(
        sung({ wordId: "a-summer", atMs: 3000 }, { wordId: "a-tears", atMs: 4000 }, { wordId: "a-bike", atMs: 5000 }),
      ),
      issues: ["songs「a1」.timeline: 「a-tears」は出現があるのに答えにありません"],
    },
    {
      name: "答えがないのに出現がある",
      input: withTimeline(sung({ wordId: "a-summer", atMs: 3000 }), []),
      issues: ["songs「a1」.timeline: 「a-summer」は出現があるのに答えにありません"],
    },
    {
      name: "盤面にないワードの出現",
      input: withTimeline(
        sung({ wordId: "a-summer", atMs: 3000 }, { wordId: "a-bike", atMs: 3000 }, { wordId: "a-sky", atMs: 4000 }),
      ),
      issues: [
        "songs「a1」.timeline.occurrences.2: 「a-sky」は盤面にありません",
        "songs「a1」.timeline: 「a-sky」は出現があるのに答えにありません",
      ],
    },
    {
      name: "曲の長さを超えた時刻",
      input: withTimeline(sung({ wordId: "a-summer", atMs: 3000 }, { wordId: "a-bike", atMs: 30_001 })),
      issues: ["songs「a1」.timeline.occurrences.1: 時刻が曲の長さを超えています"],
    },
    {
      name: "時刻の順でない並び",
      input: withTimeline(sung({ wordId: "a-summer", atMs: 3000 }, { wordId: "a-bike", atMs: 2999 })),
      issues: ["songs「a1」.timeline.occurrences.1: 時刻の順に並べてください"],
    },
  ])("答えとタイムラインの食い違いは、どこが違うかを付けて止める: $name", covers("F23"), ({ input, issues }) => {
    // Act
    const found = issuesOf(input);

    // Assert
    expect(found).toEqual(issues);
  });

  it.for<{ name: string; timeline: { durationMs: unknown; occurrences: unknown[] }; where: string; message: string }>([
    {
      name: "小数の時刻",
      timeline: sung({ wordId: "a-summer", atMs: 1.5 }, { wordId: "a-bike", atMs: 3000 }),
      where: "songs.0.timeline.occurrences.0.atMs",
      message: "ミリ秒の整数にしてください",
    },
    {
      name: "負の時刻",
      timeline: sung({ wordId: "a-summer", atMs: -1 }, { wordId: "a-bike", atMs: 3000 }),
      where: "songs.0.timeline.occurrences.0.atMs",
      message: "負にできません",
    },
    {
      name: "長さが 0",
      timeline: { durationMs: 0, occurrences: [] },
      where: "songs.0.timeline.durationMs",
      message: "1 以上にしてください",
    },
    {
      name: "長さが数でない",
      timeline: { durationMs: "30000", occurrences: [] },
      where: "songs.0.timeline.durationMs",
      message: "数にしてください",
    },
  ])(
    "時刻と曲の長さは、0 以上のミリ秒の整数（長さは 1 以上）: $name は、直し方を付けて断る",
    covers("F23"),
    ({ timeline, where, message }) => {
      // Act
      const found = issuesOf(withTimeline(timeline));

      // Assert
      expect(found.filter((issue) => issue.startsWith(`${where}: `))).toEqual([`${where}: ${message}`]);
    },
  );

  it("タイムラインのない曲は、答えだけで通る", covers("F23"), () => {
    // Arrange
    const input = { ...artistA, songs: [{ id: "a2", title: "曲A2", answers: ["a-tears"] }] };

    // Act
    const result = checkDataset(input);

    // Assert
    expect(result.ok).toBe(true);
  });
});

/** 盤面の1語: 表示するワード、オッズ、当たりか。 */
type Row = readonly [text: string, odds: number, hit: boolean];
type Game = { artistId: string; artist: string; songId: string; title: string; rows: readonly Row[] };

// 指示書（12/10）の 4〜6 の 12語と、12/11 追加決定で足した 4語（各表の終わりの4行）
const GAMES: readonly Game[] = [
  {
    artistId: "mrs-green-apple",
    artist: "Mrs. GREEN APPLE",
    songId: "ao-to-natsu",
    title: "青と夏",
    rows: [
      ["愛", 2, true],
      ["君", 2, true],
      ["今日", 2, true],
      ["僕", 3, true],
      ["大人", 3, true],
      ["幸せ", 3, false],
      ["夏", 5, true],
      ["世界", 5, false],
      ["夢", 5, false],
      ["映画", 10, true],
      ["太陽", 10, false],
      ["スイカ", 20, true],
      ["心", 2, false],
      ["恋", 3, true],
      ["宝物", 5, true],
      ["風鈴", 10, true],
    ],
  },
  {
    artistId: "back-number",
    artist: "back number",
    songId: "takane-no-hanako-san",
    title: "高嶺の花子さん",
    rows: [
      ["君", 2, true],
      ["僕", 2, true],
      ["好き", 2, true],
      ["会いたい", 3, true],
      ["キス", 3, true],
      ["夜", 3, false],
      ["海", 5, true],
      ["心", 5, false],
      ["涙", 5, false],
      ["魔法", 10, true],
      ["プレゼント", 10, false],
      ["黒魔術", 20, true],
      ["笑顔", 2, true],
      ["雨", 3, false],
      ["夏", 5, true],
      ["魔物", 10, true],
    ],
  },
  {
    artistId: "nishino-kana",
    artist: "西野カナ",
    songId: "torisetsu",
    title: "トリセツ",
    rows: [
      ["私", 2, true],
      ["好き", 2, false],
      ["あなた", 2, true],
      ["愛", 3, true],
      ["会いたい", 3, false],
      ["ありがとう", 3, true],
      ["記念日", 5, true],
      ["涙", 5, true],
      ["幸せ", 5, false],
      ["プレゼント", 10, true],
      ["テレビ", 10, false],
      ["保証", 20, true],
      ["大切", 2, true],
      ["恋", 3, false],
      ["手紙", 5, true],
      ["ディナー", 10, true],
    ],
  },
];

/** データセット `dataset` の、タイムラインを持つ曲。 */
const timedSongs = (dataset: Dataset) => dataset.songs.filter((song) => song.timeline !== undefined);
/** 先頭（ワード）の順に並べる。 */
const byText = <T extends readonly [string, ...unknown[]]>(rows: readonly T[]) =>
  rows.toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

describe("12/11 の3曲のデータ（F8、12/10 盤面指示書、12/11 追加決定）", () => {
  const loaded = (artistId: string) => datasetOf(sampleDatasets(), artistId)!;

  it("3曲の歌手（Mrs. GREEN APPLE、back number、西野カナ）のデータがある", covers("F8"), () => {
    // Act
    const artists = sampleDatasets().map((dataset) => dataset.artist);

    // Assert
    expect(artists).toEqual(
      expect.arrayContaining([
        { id: "mrs-green-apple", name: "Mrs. GREEN APPLE" },
        { id: "back-number", name: "back number" },
        { id: "nishino-kana", name: "西野カナ" },
      ]),
    );
  });

  describe.for(GAMES)("$artist「$title」", ({ artistId, songId, title, rows }) => {
    it("曲は1つで、タイムラインを持つ", covers("F23"), () => {
      // Act
      const dataset = loaded(artistId);

      // Assert
      expect(dataset.songs.map((song) => ({ id: song.id, title: song.title }))).toEqual([{ id: songId, title }]);
      expect(timedSongs(dataset)).toHaveLength(1);
    });

    it("盤面は 16語で、当たり 11・外れ 5", covers("F8"), () => {
      // Arrange
      const dataset = loaded(artistId);
      const [song] = dataset.songs;

      // Act
      const board = song!.board ?? dataset.words.map((word) => word.id);
      const hits = board.filter((id) => song!.answers.includes(id));

      // Assert
      expect(dataset.words).toHaveLength(16);
      expect(new Set(board).size).toBe(16);
      expect(new Set(dataset.words.map((word) => word.text)).size).toBe(16);
      expect({ hits: hits.length, misses: board.length - hits.length }).toEqual({ hits: 11, misses: 5 });
      expect(new Set(song!.answers).size).toBe(11);
    });

    it("オッズは ×2・×3・×5 が4つずつ、×10 が3つ、×20 が1つ", covers("F8"), () => {
      // Act
      const tiers = Object.groupBy(loaded(artistId).words, (word) => word.odds);

      // Assert
      expect(Object.fromEntries(Object.entries(tiers).map(([odds, words]) => [odds, words!.length]))).toEqual({
        2: 4,
        3: 4,
        5: 4,
        10: 3,
        20: 1,
      });
    });

    it("指示書の 12語と足した 4語が、指示書どおりのオッズと当たり外れで入っている", covers("F8"), () => {
      // Arrange
      const dataset = loaded(artistId);
      const answers = new Set(dataset.songs[0]!.answers);

      // Act
      const actual = dataset.words.map((word): Row => [word.text, word.odds, answers.has(word.id)]);

      // Assert
      expect(byText(actual)).toEqual(byText(rows));
    });

    it("当たりのワードはどれも1回以上歌われ、外れのワードは1回も歌われない", covers("F23"), () => {
      // Arrange
      const dataset = loaded(artistId);
      const { timeline } = dataset.songs[0]!;
      const counts = Object.groupBy(timeline!.occurrences, (each) => each.wordId);

      // Act
      const sung = dataset.words.map((word): [string, boolean] => [word.text, (counts[word.id]?.length ?? 0) >= 1]);

      // Assert
      expect(byText(sung)).toEqual(byText(rows.map(([text, , hit]): [string, boolean] => [text, hit])));
      expect(Object.keys(counts).filter((id) => !dataset.words.some((word) => word.id === id))).toEqual([]);
    });

    it("出現の時刻は、0 から曲の長さまでのミリ秒の整数で、時刻の順に並ぶ", covers("F23"), () => {
      // Arrange
      const { durationMs, occurrences } = loaded(artistId).songs[0]!.timeline!;

      // Act
      const times = occurrences.map((each) => each.atMs);

      // Assert
      expect(durationMs).toBeGreaterThan(0);
      expect(times.filter((atMs) => !Number.isInteger(atMs) || atMs < 0 || atMs > durationMs)).toEqual([]);
      expect(times).toEqual(times.toSorted((a, b) => a - b));
    });

    it("ビルドと同じ検査（答えとタイムラインの食い違い）を通る", covers("F23"), () => {
      // Act
      const result = checkDataset(loaded(artistId));

      // Assert
      expect(result.ok ? [] : result.issues).toEqual([]);
    });

    it("端末に渡す形には、答えもタイムラインも入らない", covers("例外60"), () => {
      // Act
      const sent = withoutAnswers(loaded(artistId));

      // Assert
      expect(sent.songs).toEqual([{ id: songId, title, answers: [] }]);
      expect(sent.words).toEqual(loaded(artistId).words);
    });
  });
});

describe("ビルドで止める、歌う曲の盤面の形（F8）", () => {
  const real = () => datasetOf(sampleDatasets(), "back-number")!;

  it("3曲のデータは通る", covers("F8"), () => {
    // Act
    const issues = sampleDatasets().flatMap((dataset) => karaokeBoardIssues(dataset));

    // Assert
    expect(issues).toEqual([]);
  });

  it("語の数、当たりの数、オッズの枠が違えば、どれも挙げる", covers("F8"), () => {
    // Arrange
    const dataset = real();
    const [first, ...rest] = dataset.words;
    const broken: Dataset = {
      ...dataset,
      words: rest.map((word, index) => (index === 0 ? { ...word, odds: 7 } : word)),
      songs: dataset.songs.map((song) => ({ ...song, answers: song.answers.filter((id) => id !== first!.id) })),
    };

    // Act
    const issues = karaokeBoardIssues(broken);

    // Assert
    expect(issues).toEqual([
      "songs「takane-no-hanako-san」: 盤面を 16語にしてください",
      "songs「takane-no-hanako-san」: 当たりを 11語にしてください",
      "songs「takane-no-hanako-san」: ×2 を 4語にしてください",
    ]);
  });

  it("タイムラインのない曲は見ない", covers("F8"), () => {
    // Arrange
    const dataset = real();
    const plain: Dataset = {
      ...dataset,
      words: dataset.words.slice(0, 3),
      songs: dataset.songs.map(({ timeline: _t, ...song }) => song),
    };

    // Act
    const issues = karaokeBoardIssues(plain);

    // Assert
    expect(issues).toEqual([]);
  });
});

describe("データに歌詞を持たない（12/11 追加決定）", () => {
  it.for([
    { name: "曲", at: "songs.0.lyrics", input: { ...artistA, songs: [{ ...artistA.songs[0]!, lyrics: "…" }] } },
    {
      name: "ワード",
      at: "words.0.line",
      input: { ...artistA, words: [{ ...artistA.words[0]!, line: "…" }, ...artistA.words.slice(1)] },
    },
  ])("$name に決めた形のほかの欄（歌詞など）があれば止める", covers("F23"), ({ at, input }) => {
    // Act
    const issues = issuesOf(input);

    // Assert
    expect(issues).toEqual([expect.stringMatching(new RegExp(`^${at.replaceAll(".", String.raw`\.`)}: `, "u"))]);
  });
});
