// 1曲の盤面を作ってデータセットに入れる:
//   node scripts/make-board.ts --artist <歌手のID> --name <歌手名> --song <曲のID> --title <曲名> --seconds <曲の長さ> --lrc <LRCファイル> [--seed <種>]
// LRC は手元だけに置く（lyrics/ はコミットしない）。出来た盤面は、語と時刻を人が見て確かめてから上げる。
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { makeBoard, parseLrc } from "./board.ts";
import type { BoardWord, PoolWord } from "./board.ts";
import { checkFile, DATA_DIR } from "./datasets.ts";
import type { Dataset } from "../src/shared/dataset.ts";

const { values } = parseArgs({
  options: {
    artist: { type: "string" },
    name: { type: "string" },
    song: { type: "string" },
    title: { type: "string" },
    seconds: { type: "string" },
    lrc: { type: "string" },
    seed: { type: "string" },
  },
});
const { artist, name, song, title, seconds, lrc } = values;
if (!artist || !name || !song || !title || !seconds || !lrc) {
  console.error(
    "使い方: node scripts/make-board.ts --artist <歌手のID> --name <歌手名> --song <曲のID> --title <曲名> --seconds <曲の長さ> --lrc <LRCファイル> [--seed <種>]",
  );
  process.exit(2);
}

const pool = JSON.parse(readFileSync(path.join(import.meta.dirname, "word-pool.json"), "utf8")) as PoolWord[];
const board = makeBoard(parseLrc(readFileSync(lrc, "utf8")), pool, values.seed ?? `${artist}/${song}`);
const file = path.join(DATA_DIR, `${artist}.json`);
const before: Dataset = existsSync(file)
  ? (JSON.parse(readFileSync(file, "utf8")) as Dataset)
  : { schemaVersion: 1, artist: { id: artist, name }, words: [], songs: [] };
writeFileSync(file, `${JSON.stringify(withSong(before, board), null, 2)}\n`);

const result = checkFile(file);
for (const word of board) {
  const sung = word.atMs.length > 0 ? `♪${word.atMs.length}（${word.atMs.map((at) => clock(at)).join(" ")}）` : "外れ";
  console.log(`×${word.odds}\t${word.text}\t${sung}`);
}
if (!result.ok) {
  for (const issue of result.issues) console.error(`NG  ${file}: ${issue}`);
  process.exit(1);
}
console.log(`OK  ${file} に「${title}」を入れました。語と時刻を確かめてから上げてください`);

/** 前に作ったこの曲と、その語を外して、作り直した盤面を入れる。 */
function withSong(dataset: Dataset, words: readonly BoardWord[]): Dataset {
  const prefix = `${song!}-`;
  const ids = words.map((_, index) => `${prefix}${String(index + 1).padStart(2, "0")}`);
  const occurrences = words
    .flatMap((word, index) => word.atMs.map((atMs) => ({ wordId: ids[index]!, atMs })))
    .toSorted((a, b) => a.atMs - b.atMs);
  return {
    ...dataset,
    words: [
      ...dataset.words.filter((word) => !word.id.startsWith(prefix)),
      ...words.map((word, index) => ({ id: ids[index]!, text: word.text, odds: word.odds })),
    ],
    songs: [
      ...dataset.songs.filter((each) => each.id !== song),
      {
        id: song!,
        title: title!,
        answers: ids.filter((_, index) => words[index]!.atMs.length > 0),
        board: ids,
        timeline: { durationMs: Number(seconds) * 1000, occurrences },
      },
    ],
  };
}

function clock(atMs: number): string {
  const total = Math.floor(atMs / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}
