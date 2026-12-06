import { describe, expect, it } from "vite-plus/test";
import { boardOf, checkDataset } from "../src/shared/dataset";
import { DEMO_DATASET, DEMO_SONG } from "../src/shared/demo";
import { artistA } from "./fixtures";

// データセットの形の決まり（ID の書き方、全体の誤り）と、デモ（練習）の盤面がその決まりを守ること

const issuesOf = (input: unknown) => {
  const result = checkDataset(input);
  return result.ok ? [] : result.issues;
};
const withArtistId = (id: string) => ({ ...artistA, artist: { ...artistA.artist, id } });

describe("ID の書き方", () => {
  it("半角の英数字で始まり、英数字と - と _ だけで40文字までの ID は通る", () => {
    for (const id of ["a", "artist-a", "A_1", "9", "a".repeat(40)]) {
      // Act
      const issues = issuesOf(withArtistId(id));

      // Assert
      expect(issues, id).toEqual([]);
    }
  });

  it("先頭が - や _ のもの、途中や後ろに使えない文字があるもの、41文字以上のものは断る", () => {
    for (const id of ["-a", "_a", "a.b", "ab!", "a b", "a".repeat(41)]) {
      // Act
      const issues = issuesOf(withArtistId(id));

      // Assert
      expect(issues, id).toEqual(["artist.id: 半角の英数字、-、_ で40文字まで"]);
    }
  });
});

describe("全体の誤り", () => {
  it("オブジェクトでないもの（null、文字列、数）は、場所を「全体」として知らせる", () => {
    for (const input of [null, "dataset", 42]) {
      // Act
      const issues = issuesOf(input);

      // Assert
      expect(issues, JSON.stringify(input)).toHaveLength(1);
      expect(issues[0]!.startsWith("全体: "), issues[0]).toBe(true);
    }
  });
});

describe("デモの盤面", () => {
  it("練習用のデータセットも、本番と同じ検査を通る", () => {
    // Act
    const result = checkDataset(DEMO_DATASET);

    // Assert
    expect(result).toEqual({ ok: true, dataset: DEMO_DATASET });
  });

  it("練習の曲の答えは、どれも盤面に並ぶワード", () => {
    // Act
    const board = boardOf(DEMO_DATASET, DEMO_SONG).map((word) => word.id);

    // Assert
    expect(DEMO_SONG.answers.length).toBeGreaterThan(0);
    for (const answer of DEMO_SONG.answers) expect(board).toContain(answer);
  });
});
