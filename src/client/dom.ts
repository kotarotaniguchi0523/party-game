/** 画面を読む小さな道具。演出、画面の切り替え、経路の移動から使う。 */

/** 端末で「動きを減らす」がオンになっている。演出を出さずに結果だけを見せる。 */
export const prefersReducedMotion = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** 要素の真ん中（画面の座標）。 */
export function centerOf(element: Element): { x: number; y: number } {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}
