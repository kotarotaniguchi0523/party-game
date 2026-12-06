import type { Dataset } from "../src/shared/dataset";

/** 盤面を `board` で絞る曲と、ワード表全体を使う曲の両方を持つ歌手。 */
export const artistA: Dataset = {
  schemaVersion: 1,
  artist: { id: "artist-a", name: "歌手A" },
  words: [
    { id: "a-summer", text: "夏", odds: 2.2 },
    { id: "a-tears", text: "涙", odds: 4.2 },
    { id: "a-bike", text: "自転車", odds: 14 },
    { id: "a-sky", text: "空", odds: 1.5 },
  ],
  songs: [
    { id: "a1", title: "曲A1", answers: ["a-summer", "a-bike"], board: ["a-summer", "a-tears", "a-bike"] },
    { id: "a2", title: "曲A2", answers: ["a-tears"] },
    { id: "a3", title: "曲A3", answers: ["a-sky"] },
  ],
};

export const artistB: Dataset = {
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
};

export const datasets = [artistA, artistB];
