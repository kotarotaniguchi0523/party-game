import type { Dataset } from "./dataset";

/** デモ（練習）用の、架空の盤面。オッズは本番と同じ5段階。本番のデータセットとは別に持ち、どの歌手にも属さない。 */
export const DEMO_DATASET: Dataset = {
  schemaVersion: 1,
  artist: { id: "demo", name: "練習" },
  words: [
    { id: "d1", text: "きみ", odds: 2 },
    { id: "d2", text: "夢", odds: 2 },
    { id: "d3", text: "空", odds: 3 },
    { id: "d4", text: "涙", odds: 3 },
    { id: "d5", text: "星", odds: 5 },
    { id: "d6", text: "約束", odds: 5 },
    { id: "d7", text: "自転車", odds: 10 },
    { id: "d8", text: "冷蔵庫", odds: 20 },
  ],
  songs: [{ id: "demo-song", title: "練習の曲", answers: ["d1", "d3", "d6", "d7"] }],
};
export const DEMO_SONG = DEMO_DATASET.songs[0]!;
