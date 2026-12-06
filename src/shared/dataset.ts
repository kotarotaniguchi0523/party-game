import * as v from "valibot";

const IdSchema = v.pipe(v.string(), v.regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/u, "半角の英数字、-、_ で40文字まで"));
const TextSchema = v.pipe(v.string(), v.trim(), v.minLength(1, "空にできません"));

const WordSchema = v.object({
  id: IdSchema,
  text: TextSchema,
  odds: v.pipe(
    v.number("数にしてください"),
    v.gtValue(1, "1より大きい数にしてください"),
    v.check((n) => Number.isInteger(Math.round(n * 1e6) / 1e5), "小数は1桁までです"),
  ),
});

const SongSchema = v.object({
  id: IdSchema,
  title: TextSchema,
  answers: v.array(IdSchema),
  board: v.optional(v.pipe(v.array(IdSchema), v.minLength(1, "空にできません"))),
});

const DatasetSchema = v.object({
  schemaVersion: v.literal(1, "1 にしてください"),
  artist: v.object({ id: IdSchema, name: TextSchema }),
  words: v.pipe(v.array(WordSchema), v.minLength(1, "1つ以上必要です")),
  songs: v.pipe(v.array(SongSchema), v.minLength(1, "1つ以上必要です")),
});

export type Dataset = v.InferOutput<typeof DatasetSchema>;
export type Word = Dataset["words"][number];
export type Song = Dataset["songs"][number];

export type DatasetCheck = { ok: true; dataset: Dataset } | { ok: false; issues: string[] };

function duplicates(ids: string[]): string[] {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const id of ids) (seen.has(id) ? twice : seen).add(id);
  return [...twice];
}

/** 上げる前の手元の検査とビルドの両方で使う、データセットの検査。 */
export function checkDataset(input: unknown): DatasetCheck {
  const parsed = v.safeParse(DatasetSchema, input);
  if (!parsed.success) {
    return { ok: false, issues: parsed.issues.map((issue) => `${v.getDotPath(issue) ?? "全体"}: ${issue.message}`) };
  }
  const dataset = parsed.output;
  const issues: string[] = [];
  for (const id of duplicates(dataset.words.map((word) => word.id))) issues.push(`words: ID「${id}」が重複しています`);
  for (const id of duplicates(dataset.songs.map((song) => song.id))) issues.push(`songs: ID「${id}」が重複しています`);

  const wordIds = new Set(dataset.words.map((word) => word.id));
  for (const song of dataset.songs) {
    const where = `songs「${song.id}」`;
    for (const key of ["answers", "board"] as const) {
      const ids = song[key] ?? [];
      for (const id of ids) if (!wordIds.has(id)) issues.push(`${where}.${key}: 「${id}」は words にありません`);
      for (const id of duplicates(ids)) issues.push(`${where}.${key}: 「${id}」が重複しています`);
    }
    if (song.board) {
      const board = new Set(song.board);
      for (const id of song.answers) {
        if (!board.has(id)) issues.push(`${where}.answers: 「${id}」が board に入っていません`);
      }
    }
  }
  return issues.length > 0 ? { ok: false, issues } : { ok: true, dataset };
}

/** その曲の盤面に並べるワード。`board` がなければ歌手のワード表全体。 */
export function boardOf(dataset: Dataset, song: Song): Word[] {
  if (!song.board) return dataset.words;
  const board = new Set(song.board);
  return dataset.words.filter((word) => board.has(word.id));
}

export const datasetOf = (datasets: readonly Dataset[], artistId: string | null): Dataset | undefined =>
  datasets.find((dataset) => dataset.artist.id === artistId);

export const songOf = (dataset: Dataset | undefined, songId: string | null): Song | undefined =>
  dataset?.songs.find((song) => song.id === songId);

/** 端末に渡す形。答えは開示のときに局面で送るので、曲の答えを空にする。 */
export const withoutAnswers = (dataset: Dataset): Dataset => ({
  ...dataset,
  songs: dataset.songs.map((song) => ({ ...song, answers: [] })),
});
