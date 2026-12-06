/**
 * 計測の表示。ルームの URL に `?perf=1` を付けたときだけ Room.tsx が `import()` で読み込む（最初の JS に入れず、付けなければ何もしない）。
 * 手順と目標は docs/performance.md。
 *
 * - 毎コマの間隔を requestAnimationFrame で記録し、直近1秒の fps、いちばん長いコマ、落ちたコマの数を出す。
 * - 演出が終わるたびに出す performance.measure（`effect:<名前>`、effects/runner.ts と effects/flight.ts）を受け、
 *   その演出のあいだのコマから、平均 fps、1% low、いちばん長いコマ、落ちたコマの数を1行にする。粒の数と描き方は measure の detail から。
 * - 「コピー」で、端末の情報と演出ごとの行を文字にしてコピーする（コピーできない端末では、下の欄から選んで写す）。
 */
const FRAME_MS = 1000 / 60;
/** これより長い間隔は、画面を隠していたあいだとして数えない。 */
const HIDDEN_MS = 1000;
/** 記録しておくコマの長さ（ミリ秒）。古いコマは、これより TRIM_MS 古くなったらまとめて捨てる。 */
const KEEP_MS = 60_000;
const TRIM_MS = 5000;

type Detail = { particles?: number; kept?: number; renderer?: string };
type Stats = { fps: number; low: number; longest: number; dropped: number; frames: number };

const fixed = (value: number, digits = 1) => (Number.isFinite(value) ? value.toFixed(digits) : "-");

/** コマの間隔（ミリ秒）から、平均 fps、1% low（遅いほうから 1% のコマの fps）、いちばん長いコマ、落ちたコマの数。 */
function statsOf(intervals: number[]): Stats {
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

export function startPerf(): () => void {
  const times: number[] = [];
  const gaps: number[] = [];
  const runs: string[] = [];
  let renderer = "-";

  const panel = document.createElement("section");
  panel.className = "perf";
  panel.setAttribute("aria-label", "計測");
  panel.innerHTML = `<p class="perf-live"></p><ol class="perf-runs"></ol>
    <div class="perf-actions"><button type="button" data-copy>コピー</button><button type="button" data-clear>消す</button></div>
    <textarea class="perf-text" readonly rows="3"></textarea>`;
  document.body.appendChild(panel);
  const live = panel.querySelector<HTMLElement>(".perf-live")!;
  const list = panel.querySelector<HTMLOListElement>(".perf-runs")!;
  const text = panel.querySelector("textarea")!;

  const device = () =>
    [
      `party-game perf ${new Date().toISOString()}`,
      navigator.userAgent,
      `画面 ${innerWidth}x${innerHeight} DPR ${devicePixelRatio} 描き方 ${renderer}`,
      "演出 | 平均fps | 1%low | 最長ms | 落ちたコマ | 粒 | 描き方",
    ].join("\n");
  const summary = () => [device(), ...runs].join("\n");

  /** `times`（古い順）のうち、`before` に当てはまる最初の番号（二分探索）。 */
  const indexWhere = (before: (time: number) => boolean) => {
    let low = 0;
    let high = times.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (before(times[mid]!)) low = mid + 1;
      else high = mid;
    }
    return low;
  };
  /** `from` から `to` までのコマの間隔。 */
  const between = (from: number, to: number) =>
    gaps.slice(
      indexWhere((time) => time < from),
      indexWhere((time) => time <= to),
    );

  let last = performance.now();
  let frame = requestAnimationFrame(function step(now) {
    times.push(now);
    gaps.push(now - last);
    last = now;
    if (now - times[0]! > KEEP_MS + TRIM_MS) {
      const old = indexWhere((time) => now - time > KEEP_MS);
      times.splice(0, old);
      gaps.splice(0, old);
    }
    frame = requestAnimationFrame(step);
  });

  const observer = new PerformanceObserver((entries) => {
    for (const entry of entries.getEntries().filter((each) => each.name.startsWith("effect:"))) {
      const detail = ((entry as PerformanceMeasure).detail ?? {}) as Detail;
      if (detail.renderer && detail.renderer !== "dom") ({ renderer } = detail);
      const stats = statsOf(between(entry.startTime, entry.startTime + entry.duration));
      const particles = detail.particles === detail.kept ? `${detail.particles}` : `${detail.particles}→${detail.kept}`;
      runs.push(
        [
          entry.name.slice("effect:".length),
          fixed(stats.fps),
          fixed(stats.low),
          fixed(stats.longest),
          stats.dropped,
          particles,
          detail.renderer ?? "-",
        ].join(" | "),
      );
      const item = document.createElement("li");
      item.textContent = runs.at(-1)!;
      list.insertBefore(item, list.firstChild);
    }
    text.value = summary();
  });
  observer.observe({ type: "measure" });

  const tick = setInterval(() => {
    const now = performance.now();
    const stats = statsOf(between(now - 1000, now));
    live.textContent = `${fixed(stats.fps, 0)}fps 最長${fixed(stats.longest, 0)}ms 落ち${stats.dropped} DPR${devicePixelRatio} ${renderer}`;
  }, 500);

  panel.addEventListener("click", (event) => {
    const button = (event.target as Element).closest("button");
    if (button?.dataset.clear !== undefined) {
      runs.length = 0;
      list.replaceChildren();
    }
    text.value = summary();
    if (button?.dataset.copy === undefined) return;
    // http の端末（LAN の開発サーバー）では Clipboard API が使えない。欄を選んでおき、手で写せるようにする
    // 安全でない接続（http）の端末には navigator.clipboard がない（DOM の型はいつもあるとしている）
    // oxlint-disable-next-line typescript/no-unnecessary-condition
    navigator.clipboard?.writeText(text.value).catch(() => {
      // 写せなくても、欄は選んである
    });
    text.select();
  });

  return () => {
    cancelAnimationFrame(frame);
    clearInterval(tick);
    observer.disconnect();
    panel.remove();
  };
}
