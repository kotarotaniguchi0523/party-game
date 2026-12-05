import { duration, easing } from "../tokens";

/** 端末で「動きを減らす」がオンになっている。演出を出さずに結果だけを見せる。 */
export const prefersReducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** 要素の真ん中（画面の座標）。 */
export function centerOf(element: Element) {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/**
 * チップが弧を描いて飛ぶ動き。要素を1つ足して Web Animations で動かし、終わったら消す。
 * 横は等速、縦は上がってから落ちる2段にして放物線に見せる。
 */
export function flyChip(from: Element, to: Element, amount: number) {
  if (prefersReducedMotion()) return;
  const a = centerOf(from);
  const b = centerOf(to);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lift = Math.min(-60, dy / 2 - 40);

  const outer = document.createElement("div");
  const chip = document.createElement("div");
  outer.className = "flying";
  outer.style.left = `${a.x}px`;
  outer.style.top = `${a.y}px`;
  chip.className = `chip-face chip-${amount}`;
  outer.appendChild(chip);
  document.body.appendChild(outer);

  const time = duration("--dur-chip-flight");
  const remove = () => outer.remove();
  outer.animate([{ transform: "translateX(0)" }, { transform: `translateX(${dx}px)` }], { duration: time });
  void chip
    .animate(
      [
        { transform: "translateY(0) scale(1)", easing: easing("--ease-throw") },
        { transform: `translateY(${lift}px) scale(1.1)`, offset: 0.45, easing: easing("--ease-fall") },
        { transform: `translateY(${dy}px) scale(.55)` },
      ],
      { duration: time },
    )
    .finished.then(remove, remove);
}
