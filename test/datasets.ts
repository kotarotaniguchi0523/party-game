/**
 * テストのデータセット。どれもアプリと同じ検査（src/shared/dataset.ts の checkDataset）を通したものだけを渡す。
 *
 * - `sampleDatasets`: 本物のデータ（src/data/*.json）。ビルドと同じ読み込み（scripts/datasets.ts の loadDatasets。
 *   ファイル名、形、ID の重複、参照の検査）で読む。src/data は Workers KV の中身で置き換わるので、ここの値（ワードの ID や
 *   オッズ）をテストに書き写さない。使うときはデータから選ぶ（`sets[0].songs` など）。
 * - `artistA`、`artistB`: 本物のデータにない場合を持つ小さなデータセット（盤面を `board` で絞る曲、答えのない曲）。
 *   ルールの数（払い戻しの額など）を決めて確かめるテストと、オラクル（test/oracles）が使う。
 *
 * RoomCore を読み込まない（オラクルは本物を駆動の中で読み込むため）。
 */
import { DATA_DIR, loadDatasets } from "../scripts/datasets";
import { checkDataset } from "../src/shared/dataset";
import type { Dataset } from "../src/shared/dataset";

/** アプリと同じ検査を通す。通らなければテストのデータが壊れているので、読み込みで止める。 */
function checked(input: Dataset): Dataset {
  const result = checkDataset(input);
  if (!result.ok) {
    throw new Error(`テストのデータセット ${input.artist.id} が検査を通らない: ${result.issues.join("、")}`);
  }
  return result.dataset;
}

/** 盤面を `board` で絞る曲と、ワード表全体を使う曲の両方を持つ歌手。曲A1 だけ歌唱中のタイムラインを持つ。 */
export const artistA: Dataset = checked({
  schemaVersion: 1,
  artist: { id: "artist-a", name: "歌手A" },
  words: [
    { id: "a-summer", text: "夏", odds: 2.2 },
    { id: "a-tears", text: "涙", odds: 4.2 },
    { id: "a-bike", text: "自転車", odds: 14 },
    { id: "a-sky", text: "空", odds: 1.5 },
  ],
  songs: [
    {
      id: "a1",
      title: "曲A1",
      answers: ["a-summer", "a-bike"],
      board: ["a-summer", "a-tears", "a-bike"],
      // 同じ時刻の2つの出現（まとめて知らせる）と、同じワードの2回目の出現
      timeline: {
        durationMs: 30_000,
        occurrences: [
          { wordId: "a-summer", atMs: 3000 },
          { wordId: "a-bike", atMs: 3000 },
          { wordId: "a-summer", atMs: 12_000 },
        ],
      },
    },
    { id: "a2", title: "曲A2", answers: ["a-tears"] },
    { id: "a3", title: "曲A3", answers: ["a-sky"] },
  ],
});

/** 答えのない曲（b2）を持つ歌手。 */
export const artistB: Dataset = checked({
  schemaVersion: 1,
  artist: { id: "artist-b", name: "歌手B" },
  words: [
    { id: "b-love", text: "愛", odds: 1.8 },
    { id: "b-star", text: "星", odds: 3.5 },
  ],
  songs: [
    { id: "b1", title: "曲B1", answers: ["b-star"] },
    { id: "b2", title: "曲B2", answers: [] },
  ],
});

/**
 * 最高配当が同点になる歌手。曲T1 は同じオッズ（5倍）の2つのワードと、低いオッズ（2倍）のワードが答え。
 * 答えの並びはデータセットの並びと逆にしてある。曲T2 は海（5倍）だけが答え。
 */
export const artistTie: Dataset = checked({
  schemaVersion: 1,
  artist: { id: "artist-tie", name: "歌手T" },
  words: [
    { id: "t-moon", text: "月", odds: 5 },
    { id: "t-sea", text: "海", odds: 5 },
    { id: "t-sky", text: "空", odds: 2 },
    { id: "t-rain", text: "雨", odds: 8 },
  ],
  songs: [
    { id: "tie1", title: "曲T1", answers: ["t-sky", "t-sea", "t-moon"] },
    { id: "tie2", title: "曲T2", answers: ["t-sea"] },
  ],
});

/** 設定の曲数（5曲）より多い 6曲を持つ歌手。曲の ID は s001 から。 */
export const artistSix: Dataset = checked({
  schemaVersion: 1,
  artist: { id: "artist-six", name: "歌手S" },
  words: [
    { id: "s-wind", text: "風", odds: 2 },
    { id: "s-road", text: "道", odds: 3 },
  ],
  songs: ["s001", "s002", "s003", "s004", "s005", "s006"].map((id) => ({ id, title: `曲${id}`, answers: ["s-wind"] })),
});

/** 歌手S と同じ ID（s001）の曲を持つ、別の歌手。曲の ID はデータセットの中でだけ重ならない。 */
export const artistTwin: Dataset = checked({
  schemaVersion: 1,
  artist: { id: "artist-twin", name: "歌手W" },
  words: [{ id: "w-snow", text: "雪", odds: 2 }],
  songs: [{ id: "s001", title: "曲W1", answers: ["w-snow"] }],
});

export const datasets = [artistA, artistB];

let samples: readonly Dataset[] | undefined;
/** 本物のデータセット（src/data）。ビルドが Worker に埋め込むものと同じ読み込みと検査を通す。初めて使うときに1回だけ読む。 */
export function sampleDatasets(): readonly Dataset[] {
  samples ??= loadDatasets(DATA_DIR).datasets;
  return samples;
}
