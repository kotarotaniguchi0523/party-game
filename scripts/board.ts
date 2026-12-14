// 時刻付きの歌詞（LRC。手元だけに置く）と語のプールから、1曲の盤面を機械的に作る。
// 出すのは語、オッズ、当たり外れ、出現の時刻だけで、歌詞は出さない。
import { createHash } from "node:crypto";

/** 時刻の付いた歌詞の1行。 */
export type Line = { atMs: number; text: string };
/** プールの語。`except` に入れた語の中に出たものは数えない（「愛」の「可愛い」）。 */
export type PoolWord = { text: string; odds: 2 | 3 | 5 | 10; except?: readonly string[] };
/** `score` は出やすさ（0〜1）。 */
export type BoardWord = { text: string; odds: number; score: number; atMs: number[] };

const TAG = /\[(?<minutes>\d+):(?<seconds>\d+(?:\.\d+)?)\]/gu;
/** 最後の行の長さの見込み。 */
const LAST_LINE_MS = 5000;
/** プールにない語として拾う字の並び。漢字は2字から、カタカナは3字から。 */
const RARE = /[一-鿿々]{2,}|[ァ-ヶー]{3,}/gu;
/** ×20 が当たりの盤面になる割合。 */
const JACKPOT_RATE = 1 / 3;
/** プールにない語の出やすさの見込み。プールの語の見込みは「1÷プールでのオッズ」。 */
const RARE_PRIOR = 0.05;
/** 見込みを、何曲分の重さで数えるか。 */
const PRIOR_SONGS = 5;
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

/**
 * 語の出やすさ（0〜1）。ほかの曲のうち、その語が歌われる曲の割合に、見込みを5曲分の重さで混ぜる。
 * ほかの曲がなければ見込みのまま、曲が増えるほど実際の割合に寄る。
 */
export function scoreOf(sungIn: number, songs: number, prior: number): number {
  return (sungIn + PRIOR_SONGS * prior) / (songs + PRIOR_SONGS);
}

/** 出やすさから決まるオッズの枠（×2・×3・×5・×10 以上）。境目は、となりの枠の「1÷オッズ」の相乗平均。 */
export function oddsOf(score: number): 2 | 3 | 5 | 10 {
  return ([2, 3, 5] as const).find((odds, index) => score * score >= 1 / (odds * ODDS[index + 1]!)) ?? 10;
}

/**
 * 盤面の16語を選ぶ。語は、プールの語と、この曲とほかの曲の歌詞に出たプールにない語。オッズの枠は出やすさで決め、
 * 語が足りない枠は、次に出やすい語で埋める。×10 と ×20 には、出やすさが ×10 の枠の語だけを使う。
 * ×20 は、その中でいちばん出にくい語。当たりかどうかは種で決め、語が足りなければ足りる形に替える。
 * どの形にもできなければ、枠ごとの語の数を言って止める。
 */
export function makeBoard(
  lines: readonly Line[],
  pool: readonly PoolWord[],
  seed: string,
  others: readonly (readonly Line[])[] = [],
): BoardWord[] {
  const roll = random(seed);
  const rare = rareWords([...lines, ...others.flat()], pool).map((text) => ({ text, prior: RARE_PRIOR, except: [] }));
  const scored = [...pool.map((word) => ({ ...word, prior: 1 / word.odds })), ...rare].map((word) => {
    const sungIn = others.filter((song) => occurrences(song, word.text, word.except).length > 0).length;
    const score = scoreOf(sungIn, others.length, word.prior);
    return { text: word.text, odds: oddsOf(score), score, atMs: occurrences(lines, word.text, word.except) };
  });
  // 出やすい順。同じ出やすさの中の順は種で決める
  const sorted = shuffled(scored, roll).toSorted((a, b) => b.score - a.score);
  const hits = sorted.filter((word) => word.atMs.length > 0);
  const misses = sorted.filter((word) => word.atMs.length === 0);
  const jackpot = roll() < JACKPOT_RATE ? 1 : 0;
  const order = shuffled(HIT_PATTERNS, roll).toSorted((a, b) => Math.abs(a[4] - jackpot) - Math.abs(b[4] - jackpot));
  for (const pattern of order) {
    const sung = bands(hits, [pattern[0], pattern[1], pattern[2], pattern[3] + pattern[4]], roll);
    const unsung = bands(
      misses,
      [...[0, 1, 2].map((tier) => SLOTS[tier]! - pattern[tier]!), 4 - pattern[3] - pattern[4]],
      roll,
    );
    if (sung && unsung) {
      // ×10 以上の枠は出にくい順。×20 が当たりなら当たりの先頭を、外れなら外れの先頭を ×20 にする
      const [top, ...tens] = pattern[4] === 1 ? [...sung[3]!, ...unsung[3]!] : [...unsung[3]!, ...sung[3]!];
      return [
        ...[0, 1, 2].flatMap((tier) =>
          [...sung[tier]!, ...unsung[tier]!].map((word) => ({ ...word, odds: ODDS[tier]! })),
        ),
        ...tens,
        { ...top!, odds: ODDS[4] },
      ];
    }
  }
  throw new Error(`盤面を作れません。${shortage(hits, misses)}`);
}

/**
 * 出やすい順の語を、枠ごとに要る数だけ選ぶ。枠の語（出やすさがその枠かそれより上）が足りなければ、次に出やすい語を足す。
 * 最後の枠（×10 以上）は、残りのうち出やすさが ×10 の枠の語を、出にくい順に選ぶ。足りなければ undefined。
 */
function bands(words: readonly BoardWord[], needs: readonly number[], roll: () => number): BoardWord[][] | undefined {
  const rest = [...words];
  const chosen = [0, 1, 2].map((tier) => {
    const natural = rest.filter((word) => word.odds <= ODDS[tier]!).length;
    return shuffled(rest.splice(0, Math.max(natural, needs[tier]!)), roll).slice(0, needs[tier]);
  });
  const high = rest.filter((word) => word.odds === ODDS[3]).toReversed();
  const enough = high.length >= needs[3]! && chosen.every((band, tier) => band.length === needs[tier]);
  return enough ? [...chosen, high.slice(0, needs[3])] : undefined;
}

/** 出やすさの枠ごとに、歌詞に出た語と出なかった語がいくつあるか。 */
function shortage(hits: readonly BoardWord[], misses: readonly BoardWord[]): string {
  const count = (words: readonly BoardWord[], odds: number) => words.filter((word) => word.odds === odds).length;
  return ODDS.slice(0, 4)
    .map((odds) => `×${odds}${odds === 10 ? "以上" : ""}: 当たり ${count(hits, odds)}語・外れ ${count(misses, odds)}語`)
    .join("、");
}
