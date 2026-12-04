/** 端末で「動きを減らす」がオンになっている。演出を出さずに結果だけを見せる。 */
export const prefersReducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * チップが弧を描いて飛ぶ動き。要素を1つ足して Web Animations で動かし、終わったら消す。
 * 横は等速、縦は上がってから落ちる2段にして放物線に見せる。
 */
export function flyChip(from: Element, to: Element, amount: number) {
  if (prefersReducedMotion()) return;
  const a = from.getBoundingClientRect();
  const b = to.getBoundingClientRect();
  const dx = b.left + b.width / 2 - (a.left + a.width / 2);
  const dy = b.top + b.height / 2 - (a.top + a.height / 2);
  const lift = Math.min(-60, dy / 2 - 40);

  const outer = document.createElement("div");
  const chip = document.createElement("div");
  outer.className = "flying";
  outer.style.left = `${a.left + a.width / 2}px`;
  outer.style.top = `${a.top + a.height / 2}px`;
  chip.className = `chip-face chip-${amount}`;
  outer.appendChild(chip);
  document.body.appendChild(outer);

  const duration = 300;
  const remove = () => outer.remove();
  outer.animate([{ transform: "translateX(0)" }, { transform: `translateX(${dx}px)` }], { duration });
  void chip
    .animate(
      [
        { transform: "translateY(0) scale(1)", easing: "cubic-bezier(.2,.7,.4,1)" },
        { transform: `translateY(${lift}px) scale(1.1)`, offset: 0.45, easing: "cubic-bezier(.6,0,.8,.4)" },
        { transform: `translateY(${dy}px) scale(.55)` },
      ],
      { duration },
    )
    .finished.then(remove, remove);
}
