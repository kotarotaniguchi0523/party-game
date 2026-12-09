/** 画面を読み、画面のタップを聞く小さな道具。演出、受け皿、画面の切り替え、経路の移動から使う。 */

/** 端末で「動きを減らす」がオンになっている。演出を出さずに結果だけを見せる。 */
export const prefersReducedMotion = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** 要素の真ん中（画面の座標）。 */
export function centerOf(element: Element): { x: number; y: number } {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/** タップとみなす、指（やマウス）を置いてから離すまでに動いてよい距離（CSS px）。ブラウザがタップとみなす幅（Chrome で 15dp ほど）に合わせる。 */
const TAP_SLOP = 16;

/**
 * 画面のどこかのタップで `handler` を呼ぶ（捕まえる段で聞くので、ボタンの上でも呼ぶ）。返す関数で外す。
 * タップは、指を置いてほとんど動かさずに離したとき。指を置いて動かすスクロールでは呼ばない（タッチは pointercancel が来る）。
 * 呼び始める前に置いた指は数えない（前の演出を終わらせたタップが、続けて始まった演出まで終わらせない）。
 * 2本目の指を置いたら（つまむなど）タップにしない。iOS の Safari はタップできる要素の上でないと click を送らないので、pointer の知らせで見る。
 */
export function onTap(handler: () => void): () => void {
  // 置いた指（主な指か、マウスの左ボタン）と、置いた場所。ほかの指や右クリックは数えない
  let start: { id: number; x: number; y: number } | null = null;
  const press = ({ pointerId: id, isPrimary, button, clientX: x, clientY: y }: PointerEvent) => {
    // 2本目の指が来たら、ひとつのタップでなく指でのしぐさなので、置いていた指も数えない
    start = isPrimary && button === 0 ? { id, x, y } : null;
  };
  const release = ({ pointerId, clientX, clientY }: PointerEvent) => {
    if (start?.id !== pointerId) return;
    if (Math.hypot(clientX - start.x, clientY - start.y) < TAP_SLOP) handler();
    start = null;
  };
  const cancel = ({ pointerId }: PointerEvent) => {
    if (start?.id === pointerId) start = null;
  };
  addEventListener("pointerdown", press, { capture: true });
  addEventListener("pointerup", release, { capture: true });
  addEventListener("pointercancel", cancel, { capture: true });
  return () => {
    removeEventListener("pointerdown", press, { capture: true });
    removeEventListener("pointerup", release, { capture: true });
    removeEventListener("pointercancel", cancel, { capture: true });
  };
}
