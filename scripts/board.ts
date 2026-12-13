// 時刻付きの歌詞（LRC。手元だけに置く）と語のプールから、1曲の盤面を機械的に作る。
// 出すのは語、オッズ、当たり外れ、出現の時刻だけで、歌詞は出さない。
import { createHash } from "node:crypto";

/** 時刻の付いた歌詞の1行。 */
export type Line = { atMs: number; text: string };
/** プールの語。`except` に入れた語の中に出たものは数えない（「愛」の「可愛い」）。 */
export type PoolWord = { text: string; odds: 2 | 3 | 5 | 10; except?: readonly string[] };
export type BoardWord = { text: string; odds: number; atMs: number[] };

const TAG = /\[(?<minutes>\d+):(?<seconds>\d+(?:\.\d+)?)\]/gu;
/** 最後の行の長さの見込み。 */
const LAST_LINE_MS = 5000;
/** プールにない語として拾う字の並び。漢字は2字から、カタカナは3字から。 */
const RARE = /[一-鿿々]{2,}|[ァ-ヶー]{3,}/gu;
/** ×20 が当たりの盤面になる割合。 */
const JACKPOT_RATE = 1 / 3;
/** オッズの枠（×2・×3・×5・×10・×20）ごとの語の数。 */
const SLOTS = [4, 4, 4, 3, 1] as const;
const ODDS = [2, 3, 5, 10, 20] as const;
/** 枠ごとの当たりの数。どれも合わせて11。 */
const HIT_PATTERNS = [
  [4, 2, 2, 2, 1],
  [3, 3, 2, 2, 1],
  [3, 2, 3, 2, 1],
  [4, 3, 2, 1, 1],
  [3, 3, 3, 1, 1],
  [4, 2, 2, 3, 0],
  [3, 3, 2, 3, 0],
  [3, 2, 3, 3, 0],
  [4, 3, 2, 2, 0],
  [4, 3, 3, 1, 0],
  [3, 3, 3, 2, 0],
] as const;

/** LRC を読む。1行にいくつも時刻があれば、その数だけ行にする。曲名などの行と、歌詞のない行は捨てる。 */
export function parseLrc(source: string): Line[] {
  return source
    .split(/\r?\n/u)
    .flatMap((raw) => {
      const text = raw.replaceAll(TAG, "").normalize("NFKC").trim();
      const times = [...raw.matchAll(TAG)].map((tag) =>
        Math.round((Number(tag.groups!.minutes) * 60 + Number(tag.groups!.seconds)) * 1000),
      );
      return text === "" ? [] : times.map((atMs) => ({ atMs, text }));
    })
    .toSorted((a, b) => a.atMs - b.atMs);
}

/** 行の中で語が出る位置。`except` の語の中に出たものは除く。 */
function positions(text: string, word: string, except: readonly string[]): number[] {
  let masked = text;
  for (const each of except) masked = masked.replaceAll(each, "\0".repeat(each.length));
  const found: number[] = [];
  for (let at = masked.indexOf(word); at !== -1; at = masked.indexOf(word, at + word.length)) found.push(at);
  return found;
}

/** 語が歌われる時刻。行の頭の時刻から、行の中での位置の分だけ次の行へ寄せる。 */
export function occurrences(lines: readonly Line[], word: string, except: readonly string[] = []): number[] {
  return lines.flatMap((line, index) => {
    const span = (lines[index + 1]?.atMs ?? line.atMs + LAST_LINE_MS) - line.atMs;
    return positions(line.text, word, except).map((at) => line.atMs + Math.round((span * at) / line.text.length));
  });
}

/** 歌詞に出る、プールにない語。プールの語を含むものは、その語の出現として数えるので拾わない。 */
export function rareWords(lines: readonly Line[], pool: readonly PoolWord[]): string[] {
  const runs = lines.flatMap((line) => line.text.match(RARE) ?? []);
  return [...new Set(runs)].filter((run) => !pool.some((word) => run.includes(word.text))).toSorted();
}

/** 種から決まる乱数。同じ曲からは、いつも同じ盤面を作る。 */
function random(seed: string): () => number {
  let count = 0;
  return () => {
    count += 1;
    return createHash("sha256").update(`${seed}/${count}`).digest().readUInt32BE(0) / 2 ** 32;
  };
}

function shuffled<T>(items: readonly T[], roll: () => number): T[] {
  return items
    .map((item) => ({ item, key: roll() }))
    .toSorted((a, b) => a.key - b.key)
    .map(({ item }) => item);
}

type Candidates = { hits: BoardWord[]; misses: BoardWord[] };

/**
 * 盤面の16語を選ぶ。×2・×3・×5 はプールの同じ枠の語から、×10 と ×20 はプールの ×10 の語と、歌詞に出たプールにない語から選ぶ。
 * ×20 が当たりかどうかは種で決め、語が足りなければ足りる形に替える。どの形にもできなければ、足りない枠を言って止める。
 */
export function makeBoard(lines: readonly Line[], pool: readonly PoolWord[], seed: string): BoardWord[] {
  const roll = random(seed);
  const found = pool.map((word) => ({
    text: word.text,
    odds: word.odds,
    atMs: occurrences(lines, word.text, word.except),
  }));
  const rare = rareWords(lines, pool).map((text) => ({ text, odds: 10, atMs: occurrences(lines, text) }));
  const tiers: Candidates[] = [2, 3, 5, 10].map((odds) => {
    const words = shuffled(
      [...found, ...rare].filter((word) => word.odds === odds),
      roll,
    );
    return {
      hits: words.filter((word) => word.atMs.length > 0),
      misses: words.filter((word) => word.atMs.length === 0),
    };
  });
  const jackpot = roll() < JACKPOT_RATE ? 1 : 0;
  const order = shuffled(HIT_PATTERNS, roll).toSorted((a, b) => Math.abs(a[4] - jackpot) - Math.abs(b[4] - jackpot));
  const fits = (pattern: readonly number[]) =>
    [0, 1, 2].every((tier) => enough(tiers[tier]!, pattern[tier]!, SLOTS[tier]! - pattern[tier]!)) &&
    enough(tiers[3]!, pattern[3]! + pattern[4]!, SLOTS[3] + SLOTS[4] - pattern[3]! - pattern[4]!);
  const pattern = order.find((each) => fits(each));
  if (!pattern) throw new Error(`盤面を作れません。${shortage(tiers)}`);
  const high = tiers[3]!;
  const top = pattern[4] === 1 ? high.hits[pattern[3]]! : high.misses[SLOTS[3] - pattern[3]]!;
  return [
    ...[0, 1, 2, 3].flatMap((tier) =>
      [
        ...tiers[tier]!.hits.slice(0, pattern[tier]),
        ...tiers[tier]!.misses.slice(0, SLOTS[tier]! - pattern[tier]!),
      ].map((word) => ({ ...word, odds: ODDS[tier]! })),
    ),
    { ...top, odds: ODDS[4] },
  ];
}

function enough(tier: Candidates, hits: number, misses: number): boolean {
  return tier.hits.length >= hits && tier.misses.length >= misses;
}

/** 枠ごとに、歌詞に出た語と出なかった語がいくつあるか。 */
function shortage(tiers: readonly Candidates[]): string {
  return tiers
    .map(
      (tier, index) =>
        `×${ODDS[index]!}${index === 3 ? "以上" : ""}: 当たり ${tier.hits.length}語・外れ ${tier.misses.length}語`,
    )
    .join("、");
}
