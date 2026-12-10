import * as v from "valibot";

const IdSchema = v.pipe(v.string(), v.regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/u, "半角の英数字、-、_ で40文字まで"));
const TextSchema = v.pipe(v.string(), v.trim(), v.minLength(1, "空にできません"));

const WordSchema = v.strictObject({
  id: IdSchema,
  text: TextSchema,
  odds: v.pipe(
    v.number("数にしてください"),
    v.gtValue(1, "1より大きい数にしてください"),
    v.check((n) => Number.isInteger(Math.round(n * 1e6) / 1e5), "小数は1桁までです"),
  ),
});

const MsSchema = v.pipe(
  v.number("数にしてください"),
  v.integer("ミリ秒の整数にしてください"),
  v.minValue(0, "負にできません"),
);

/** ワードが歌われる時刻（曲の頭から）と曲の長さ（F23）。 */
const TimelineSchema = v.strictObject({
  durationMs: v.pipe(MsSchema, v.minValue(1, "1 以上にしてください")),
  occurrences: v.array(v.strictObject({ wordId: IdSchema, atMs: MsSchema })),
});

const SongSchema = v.strictObject({
  id: IdSchema,
  title: TextSchema,
  answers: v.array(IdSchema),
  board: v.optional(v.pipe(v.array(IdSchema), v.minLength(1, "空にできません"))),
  timeline: v.optional(TimelineSchema),
});

const DatasetSchema = v.strictObject({
  schemaVersion: v.literal(1, "1 にしてください"),
  artist: v.strictObject({ id: IdSchema, name: TextSchema }),
  words: v.pipe(v.array(WordSchema), v.minLength(1, "1つ以上必要です")),
  songs: v.pipe(v.array(SongSchema), v.minLength(1, "1つ以上必要です")),
});

export type Dataset = v.InferOutput<typeof DatasetSchema>;
export type Word = Dataset["words"][number];
export type Song = Dataset["songs"][number];
export type Timeline = NonNullable<Song["timeline"]>;

export type DatasetCheck = { ok: true; dataset: Dataset } | { ok: false; issues: string[] };

/** 2回以上出てくる ID。2回目に出てきた順に1つずつ。 */
const duplicates = (ids: readonly string[]): string[] => [
  ...new Set(ids.filter((id, index) => ids.indexOf(id) !== index)),
];

/** `known` にない ID。出てきた順に。 */
const missing = (ids: readonly string[], known: ReadonlySet<string>): string[] => ids.filter((id) => !known.has(id));

/** 上げる前の手元の検査とビルドの両方で使う、データセットの検査。 */
export function checkDataset(input: unknown): DatasetCheck {
  const parsed = v.safeParse(DatasetSchema, input);
  if (!parsed.success) {
    return { ok: false, issues: parsed.issues.map((issue) => `${v.getDotPath(issue) ?? "全体"}: ${issue.message}`) };
  }
  const dataset = parsed.output;
  const wordIds = new Set(dataset.words.map((word) => word.id));
  const issues = [
    ...duplicates(dataset.words.map((word) => word.id)).map((id) => `words: ID「${id}」が重複しています`),
    ...duplicates(dataset.songs.map((song) => song.id)).map((id) => `songs: ID「${id}」が重複しています`),
    ...dataset.songs.flatMap((song) => songIssues(song, wordIds)),
  ];
  return issues.length > 0 ? { ok: false, issues } : { ok: true, dataset };
}

/** 曲の答えと盤面の誤り: words にない ID、重複した ID、盤面に入っていない答え。 */
function songIssues(song: Song, wordIds: ReadonlySet<string>): string[] {
  const where = `songs「${song.id}」`;
  const listed = (["answers", "board"] as const).flatMap((key) => {
    const ids = song[key] ?? [];
    return [
      ...missing(ids, wordIds).map((id) => `${where}.${key}: 「${id}」は words にありません`),
      ...duplicates(ids).map((id) => `${where}.${key}: 「${id}」が重複しています`),
    ];
  });
  // 盤面を絞らない曲は、ワード表全体が盤面なので、答えは words にあれば盤面にもある
  const offBoard = song.board === undefined ? [] : missing(song.answers, new Set(song.board));
  return [
    ...listed,
    ...offBoard.map((id) => `${where}.answers: 「${id}」が board に入っていません`),
    ...(song.timeline ? timelineIssues(song, song.timeline, wordIds) : []),
  ];
}

function timelineIssues(song: Song, timeline: Timeline, wordIds: ReadonlySet<string>): string[] {
  const where = `songs「${song.id}」.timeline`;
  const board = new Set(song.board ?? wordIds);
  const sung = new Set(timeline.occurrences.map((each) => each.wordId));
  const answers = new Set(song.answers);
  return [
    ...timeline.occurrences.flatMap(({ wordId, atMs }, index) => [
      ...(atMs > timeline.durationMs ? [`${where}.occurrences.${index}: 時刻が曲の長さを超えています`] : []),
      ...(atMs < (timeline.occurrences[index - 1]?.atMs ?? 0)
        ? [`${where}.occurrences.${index}: 時刻の順に並べてください`]
        : []),
      ...(board.has(wordId) ? [] : [`${where}.occurrences.${index}: 「${wordId}」は盤面にありません`]),
    ]),
    ...song.answers.filter((id) => !sung.has(id)).map((id) => `${where}: 答えの「${id}」に出現がありません`),
    ...[...sung].filter((id) => !answers.has(id)).map((id) => `${where}: 「${id}」は出現があるのに答えにありません`),
  ];
}

/** タイムラインのある曲の盤面（12/10 盤面指示書）。tiers はオッズごとの語の数。 */
const KARAOKE_BOARD = { words: 16, hits: 11, tiers: { 2: 4, 3: 4, 5: 4, 10: 3, 20: 1 } } as const;

/** タイムラインのある曲の盤面が、語の数、当たりの数、オッズの枠に合わないところ。 */
export function karaokeBoardIssues(dataset: Dataset): string[] {
  return dataset.songs
    .filter((song) => song.timeline !== undefined)
    .flatMap((song) => {
      const board = boardOf(dataset, song);
      const hits = board.filter((word) => song.answers.includes(word.id)).length;
      const tiers = Object.entries(KARAOKE_BOARD.tiers).filter(
        ([odds, count]) => board.filter((word) => word.odds === Number(odds)).length !== count,
      );
      return [
        ...(board.length === KARAOKE_BOARD.words ? [] : [`盤面を ${KARAOKE_BOARD.words}語にしてください`]),
        ...(hits === KARAOKE_BOARD.hits ? [] : [`当たりを ${KARAOKE_BOARD.hits}語にしてください`]),
        ...tiers.map(([odds, count]) => `×${odds} を ${count}語にしてください`),
      ].map((issue) => `songs「${song.id}」: ${issue}`);
    });
}

/** その曲の盤面に並べるワード。`board` がなければ歌手のワード表全体。 */
export function boardOf(dataset: Dataset, song: Song): Word[] {
  if (song.board === undefined) return dataset.words;
  const board = new Set(song.board);
  return dataset.words.filter((word) => board.has(word.id));
}

export const datasetOf = (datasets: readonly Dataset[], artistId: string | null): Dataset | undefined =>
  datasets.find((dataset) => dataset.artist.id === artistId);

export const songOf = (dataset: Dataset | undefined, songId: string | null): Song | undefined =>
  dataset?.songs.find((song) => song.id === songId);

/** 端末に渡す形。答えは開示のときに局面で送るので空にし、タイムラインも抜く（例外60）。 */
export const withoutAnswers = (dataset: Dataset): Dataset => ({
  ...dataset,
  songs: dataset.songs.map(({ timeline: _timeline, ...song }) => ({ ...song, answers: [] })),
});
