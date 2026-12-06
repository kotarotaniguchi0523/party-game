/**
 * 計測の表示（perf.ts）の数え方。コマの記録と、演出ごとの1行、直近1秒の1行を作る。DOM には触らない。
 */
const FRAME_MS = 1000 / 60;
/** これより長い間隔は、画面を隠していたあいだとして数えない。 */
const HIDDEN_MS = 1000;
/** 記録しておくコマの長さ（ミリ秒）。古いコマは、これより TRIM_MS 古くなったらまとめて捨てる。 */
const KEEP_MS = 60_000;
const TRIM_MS = 5000;

/** 演出が performance.measure の detail に添える値（effects/runner.ts と effects/flight.ts）。 */
export type Detail = { particles?: number; kept?: number; renderer?: string };
type Stats = { fps: number; low: number; longest: number; dropped: number; frames: number };

/** 小数 `digits` 桁の文字。数でない（コマがない）ときは「-」。 */
export const fixed = (value: number, digits = 1): string => (Number.isFinite(value) ? value.toFixed(digits) : "-");

/** コマの間隔（ミリ秒）から、平均 fps、1% low（遅いほうから 1% のコマの fps）、いちばん長いコマ、落ちたコマの数。 */
export function statsOf(intervals: readonly number[]): Stats {
  const frames = intervals.filter((ms) => ms < HIDDEN_MS);
  const total = frames.reduce((sum, ms) => sum + ms, 0);
  const sorted = frames.toSorted((a, b) => b - a);
  const slowest = sorted[Math.floor(sorted.length / 100)] ?? Number.NaN;
  return {
    fps: (frames.length * 1000) / total,
    low: 1000 / slowest,
    longest: sorted[0] ?? Number.NaN,
    dropped: frames.reduce((sum, ms) => sum + Math.max(0, Math.round(ms / FRAME_MS) - 1), 0),
    frames: frames.length,
  };
}

/** 毎コマの時刻の記録。直近 KEEP_MS ほどを持ち、時刻の範囲でコマの間隔を取り出す。 */
export class FrameLog {
  /** コマの時刻（古い順）と、前のコマからの間隔。 */
  private readonly times: number[] = [];
  private readonly gaps: number[] = [];
  private last: number;
  constructor(start: number) {
    this.last = start;
  }

  /** `now` に1コマ描いた。 */
  record(now: number): void {
    this.times.push(now);
    this.gaps.push(now - this.last);
    this.last = now;
    if (now - this.times[0]! > KEEP_MS + TRIM_MS) {
      const old = this.indexWhere((time) => now - time > KEEP_MS);
      this.times.splice(0, old);
      this.gaps.splice(0, old);
    }
  }

  /** `from` から `to` までに描いたコマの、前のコマからの間隔。 */
  between(from: number, to: number): number[] {
    return this.gaps.slice(
      this.indexWhere((time) => time < from),
      this.indexWhere((time) => time <= to),
    );
  }

  /** `times`（古い順）のうち、`before` に当てはまらない最初の番号（二分探索）。 */
  private indexWhere(before: (time: number) => boolean) {
    let low = 0;
    let high = this.times.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (before(this.times[mid]!)) low = mid + 1;
      else high = mid;
    }
    return low;
  }
}

/** 演出1つの行: 名前、平均 fps、1% low、いちばん長いコマ、落ちたコマ、粒の数（減らしたら「最初→残り」）、描き方。 */
export function runLine(name: string, detail: Detail, intervals: readonly number[]): string {
  const stats = statsOf(intervals);
  const particles = detail.particles === detail.kept ? `${detail.particles}` : `${detail.particles}→${detail.kept}`;
  return [
    name,
    fixed(stats.fps),
    fixed(stats.low),
    fixed(stats.longest),
    stats.dropped,
    particles,
    detail.renderer ?? "-",
  ].join(" | ");
}

/** 端末の描き方。DOM で動かした演出（チップの飛び）は描き方を知らないので、前のまま。 */
export const rendererOf = (current: string, detail: Detail): string =>
  detail.renderer && detail.renderer !== "dom" ? detail.renderer : current;

/** 直近1秒の行。 */
export function liveLine(intervals: readonly number[], dpr: number, renderer: string): string {
  const stats = statsOf(intervals);
  return `${fixed(stats.fps, 0)}fps 最長${fixed(stats.longest, 0)}ms 落ち${stats.dropped} DPR${dpr} ${renderer}`;
}
