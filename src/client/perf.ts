/**
 * 計測の表示。ルームの URL に `?perf=1` を付けたときだけ Room.tsx が `import()` で読み込む（最初の JS に入れず、付けなければ何もしない）。
 * 手順と目標は docs/performance.md。
 *
 * - 毎コマの間隔を requestAnimationFrame で記録し、直近1秒の fps、いちばん長いコマ、落ちたコマの数を出す。
 * - 演出が終わるたびに出す performance.measure（`effect:<名前>`、effects/runner.ts と effects/flight.ts）を受け、
 *   その演出のあいだのコマから、平均 fps、1% low、いちばん長いコマ、落ちたコマの数を1行にする。粒の数と描き方は measure の detail から。
 * - 「コピー」で、端末の情報と演出ごとの行を文字にしてコピーする（コピーできない端末では、下の欄から選んで写す）。
 */
import { FrameLog, liveLine, rendererOf, runLine } from "./perf-stats";
import type { Detail } from "./perf-stats";

export function startPerf(): () => void {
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

  const frames = new FrameLog(performance.now());
  let frame = requestAnimationFrame(function step(now) {
    frames.record(now);
    frame = requestAnimationFrame(step);
  });

  const observer = new PerformanceObserver((entries) => {
    for (const entry of entries.getEntries().filter((each) => each.name.startsWith("effect:"))) {
      const detail = ((entry as PerformanceMeasure).detail ?? {}) as Detail;
      renderer = rendererOf(renderer, detail);
      runs.push(
        runLine(
          entry.name.slice("effect:".length),
          detail,
          frames.between(entry.startTime, entry.startTime + entry.duration),
        ),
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
    live.textContent = liveLine(frames.between(now - 1000, now), devicePixelRatio, renderer);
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
