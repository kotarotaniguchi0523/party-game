import { describe, expect, it } from "vite-plus/test";
import words from "../scripts/word-pool.json" with { type: "json" };
import { makeBoard, occurrences, oddsOf, parseLrc, rareWords, scoreOf } from "../scripts/board";
import type { PoolWord } from "../scripts/board";

const pool = words as PoolWord[];
/** 作り話の歌詞（実在の曲ではない）。 */
const LRC = `[ti:ためしの歌]
[00:10.00]君と歩いた真夏の海で
[00:15.00]僕は可愛い猫を見ていた
[00:20.00][01:20.00]好きだよと言えない夜に 涙がこぼれた
[00:26.00]明日の約束 手紙に書いて
[00:31.00]笑顔のままで 愛を歌うよ
[00:36.50]観覧車の上で 夢を見ていた
[00:42.00]君の声が 風に消えていく
[00:48.00]コーヒーの湯気と 花火の匂い
[00:54.00]ありがとう 世界は光る
[01:00.00]望遠鏡で星を探した 僕と君
[01:08.00]キスをして 魔法がとけた
[01:14.00]
`;
const lines = parseLrc(LRC);
const seeds = Array.from({ length: 300 }, (_, index) => `seed-${index}`);

describe("LRC を読む", () => {
  it("分と秒をミリ秒にし、曲名の行と歌詞のない行を捨てる", () => {
    // Act
    const read = parseLrc("[ti:題]\n[00:01.50]あ\n[00:03.00]\n[01:02.25]い");

    // Assert
    expect(read).toEqual([
      { atMs: 1500, text: "あ" },
      { atMs: 62_250, text: "い" },
    ]);
  });

  it("1行にいくつも時刻があれば、その数だけ行にして時刻の順に並べる", () => {
    // Act
    const read = parseLrc("[00:20.00][01:20.00]あ\r\n[00:30.00]い");

    // Assert
    expect(read).toEqual([
      { atMs: 20_000, text: "あ" },
      { atMs: 30_000, text: "い" },
      { atMs: 80_000, text: "あ" },
    ]);
  });

  it("半角カタカナと全角の英数字をそろえ、前後の空白を取る", () => {
    // Act
    const read = parseLrc("[00:01.00] ｽｲｶ ＡＢ１ ");

    // Assert
    expect(read).toEqual([{ atMs: 1000, text: "スイカ AB1" }]);
  });
});

describe("語が歌われる時刻", () => {
  const two = [
    { atMs: 10_000, text: "あ夏いう夏" },
    { atMs: 20_000, text: "真夏" },
  ];

  it("行の頭の時刻から、行の中での位置の分だけ次の行へ寄せる。最後の行は5秒と見込む", () => {
    // Act
    const sung = occurrences(two, "夏");

    // Assert: 5字の行の2字目と5字目、2字の行の2字目
    expect(sung).toEqual([12_000, 18_000, 22_500]);
  });

  it("同じ行に続けて出たら、重ねずに数える", () => {
    // Act
    const sung = occurrences([{ atMs: 0, text: "ララララ" }], "ララ");

    // Assert
    expect(sung).toEqual([0, 2500]);
  });

  it("除く語の中に出たものは数えない", () => {
    // Act
    const sung = occurrences([{ atMs: 0, text: "可愛い愛" }], "愛", ["可愛"]);

    // Assert
    expect(sung).toEqual([3750]);
  });

  it("出ない語には時刻がない", () => {
    // Act
    const sung = occurrences(two, "冬");

    // Assert
    expect(sung).toEqual([]);
  });
});

describe("プールにない語", () => {
  it("漢字2字以上とカタカナ3字以上の並びを、重ねずに拾う", () => {
    // Act
    const rare = rareWords(
      [
        { atMs: 0, text: "望遠鏡とメロンとパン" },
        { atMs: 1, text: "望遠鏡の湯気 山" },
      ],
      pool,
    );

    // Assert
    expect(rare).toEqual(["メロン", "望遠鏡", "湯気"]);
  });

  it("プールの語を含む並びは拾わない", () => {
    // Act
    const rare = rareWords([{ atMs: 0, text: "真夏 花火大会 スイカ" }], pool);

    // Assert
    expect(rare).toEqual([]);
  });
});

describe("盤面を作る", () => {
  const boards = seeds.map((seed) => makeBoard(lines, pool, seed));
  const hit = (word: { atMs: number[] }) => word.atMs.length > 0;

  it("どの種でも16語で、オッズの枠は 4・4・4・3・1、当たりは11語", () => {
    // Act
    const shapes = boards.map((board) => ({
      odds: board.map((word) => word.odds).join(" "),
      hits: board.filter((word) => hit(word)).length,
      texts: new Set(board.map((word) => word.text)).size,
    }));

    // Assert
    expect(new Set(shapes.map((shape) => JSON.stringify(shape)))).toEqual(
      new Set([JSON.stringify({ odds: "2 2 2 2 3 3 3 3 5 5 5 5 10 10 10 20", hits: 11, texts: 16 })]),
    );
  });

  it("当たりの語の時刻は歌詞のとおりで、外れの語は歌詞に出ない", () => {
    // Act
    const chosen = boards.flat();

    // Assert
    expect(chosen.map((word) => word.atMs)).toEqual(
      chosen.map((word) => occurrences(lines, word.text, pool.find((each) => each.text === word.text)?.except)),
    );
  });

  it("×2・×3・×5 はプールの同じ枠の語から、×10 と ×20 はプールの ×10 の語かプールにない語から選ぶ", () => {
    // Arrange
    const rare = rareWords(lines, pool);
    /** プールでの枠。プールにない語は ×10 の枠に入る。 */
    const tierOf = (text: string) => pool.find((each) => each.text === text)?.odds ?? (rare.includes(text) ? 10 : 0);

    // Act
    const chosen = boards.flat();

    // Assert
    expect(chosen.map((word) => tierOf(word.text))).toEqual(chosen.map((word) => Math.min(word.odds, 10)));
  });

  it("×20 が当たるのは、およそ3回に1回", () => {
    // Act
    const jackpots = boards.filter((board) => hit(board[15]!)).length;

    // Assert: 300回で、3分の1（100回）の前後
    expect(jackpots).toBeGreaterThan(75);
    expect(jackpots).toBeLessThan(125);
  });

  it("同じ種からは同じ盤面を作り、種が違えば盤面が変わる", () => {
    // Act
    const again = makeBoard(lines, pool, "seed-0");

    // Assert
    expect(again).toEqual(boards[0]);
    expect(new Set(boards.map((board) => board.map((word) => word.text).join(","))).size).toBeGreaterThan(250);
  });

  it("×20 の当たりに使える語がなければ、×20 を外れにした盤面にする", () => {
    // Arrange: ×10 以上の当たりを「望遠鏡」だけにする
    const few = lines.filter((line) => !/猫|観覧車|コーヒー/u.test(line.text));

    // Act
    const made = seeds.map((seed) => makeBoard(few, pool, seed));

    // Assert
    expect(made.some((board) => hit(board[15]!))).toBe(false);
    expect(made.every((board) => board.filter((word) => hit(word)).length === 11)).toBe(true);
  });

  it("語が足りなければ、枠ごとの語の数を言って止める", () => {
    // Act
    const make = () => makeBoard([{ atMs: 0, text: "君と僕" }], pool, "seed");

    // Assert
    expect(make).toThrow(
      "盤面を作れません。×2: 当たり 2語・外れ 12語、×3: 当たり 0語・外れ 25語、×5: 当たり 0語・外れ 30語、×10以上: 当たり 0語・外れ 40語",
    );
  });
});

describe("出やすさとオッズ", () => {
  it.for([
    { name: "ほかの曲がなければ見込みのまま", sungIn: 0, songs: 0, prior: 0.5, score: 0.5 },
    { name: "10曲とも歌われれば、見込みが低くても上がる", sungIn: 10, songs: 10, prior: 0.1, score: 0.7 },
    { name: "20曲で1度も歌われなければ、見込みが高くても下がる", sungIn: 0, songs: 20, prior: 0.5, score: 0.1 },
  ])("歌われた曲の割合に、見込みを5曲分の重さで混ぜる: $name", ({ sungIn, songs, prior, score }) => {
    // Act
    const mixed = scoreOf(sungIn, songs, prior);

    // Assert
    expect(mixed).toBeCloseTo(score, 10);
  });

  it("オッズの枠の境目は、となりの枠の「1÷オッズ」の相乗平均", () => {
    // Act
    const odds = [0.5, 0.41, 0.4, 0.26, 0.25, 0.15, 0.14, 0.05].map((score) => oddsOf(score));

    // Assert
    expect(odds).toEqual([2, 2, 3, 3, 5, 5, 10, 10]);
  });

  it("ほかの曲でよく歌われる語は低いオッズになり、語が足りない枠は次に出やすい語で埋める", () => {
    // Arrange: 20曲のどれにも「コーヒー」（プールでは ×10）が出て、ほかの語は出ない
    const others = Array.from({ length: 20 }, () => [{ atMs: 0, text: "コーヒーを飲む" }]);

    // Act
    const boards = seeds.map((seed) => makeBoard(lines, pool, seed, others));
    const coffee = boards.flat().filter((word) => word.text === "コーヒー");

    // Assert: ×2 の枠の当たりは「コーヒー」だけになるので、どの盤面にも ×2 で入る
    expect(coffee.map((word) => word.odds)).toEqual(boards.map(() => 2));
    expect(new Set(boards.map((board) => board.map((word) => word.odds).join(" ")))).toEqual(
      new Set(["2 2 2 2 3 3 3 3 5 5 5 5 10 10 10 20"]),
    );
    expect(new Set(boards.map((board) => board.filter((word) => word.atMs.length > 0).length))).toEqual(new Set([11]));
  });

  it("ほかの曲にだけ出るプールにない語も、外れの候補になる", () => {
    // Arrange
    const others = [[{ atMs: 0, text: "潜水艦で行く" }]];

    // Act
    const chosen = seeds.flatMap((seed) => makeBoard(lines, pool, seed, others));

    // Assert
    expect(chosen.find((word) => word.text === "潜水艦")).toMatchObject({ atMs: [] });
  });

  it("×20 は、×10 以上の枠でいちばん出にくい語にする", () => {
    // Act: この歌詞には、プールにない当たりの語（出やすさ 5%）がある
    const tops = seeds.map((seed) => makeBoard(lines, pool, seed)[15]!).filter((word) => word.atMs.length > 0);

    // Assert
    expect(new Set(tops.map((word) => word.score))).toEqual(new Set([0.05]));
  });
});
