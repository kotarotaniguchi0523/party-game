import type { Chip } from "../../shared/rules";
import { SHOWN } from "../chip-layout";
import { centerOf, prefersReducedMotion } from "../dom";
import { duration, easing, length } from "../tokens";
import { playChip } from "./sound";

/**
 * 額面ごとに飛ばすチップの枚数は、山に積んで見せる絵の枚数（chip-layout.ts の SHOWN）と同じ。額が大きいほど多く、
 * 間を空けて続けて飛ばし、1枚ずつ積まれていくように見せる。いちばん大きい 500 の6枚でも、最後の1枚が 0.7 秒ほどで着く。
 */
const flightChips = (amount: number) => (SHOWN as Partial<Record<number, number>>)[amount] ?? 1;
/** 山のチップが着いたときの弾み。山の子の置き場所は styles の translate なので、transform で重ねる。 */
const SETTLE: Keyframe[] = [
  { opacity: 0, transform: "translateY(-6px) scale(1.15, 0.8)" },
  { opacity: 1, transform: "translateY(1px) scale(0.92, 1.08)", offset: 0.55 },
  { opacity: 1, transform: "none" },
];

/** 賭けたチップの飛び終わり。却下されたチップは、飛び終わってから手元へ戻す。 */
const inFlight = new Map<string, Promise<unknown>>();

/**
 * チップを `count` 枚、少しずつ間を空けて弧を描いて飛ばす。要素を足して Web Animations で動かし、着いたら沈めて消す。
 * 横は等速、縦は上がってから落ちる2段にして放物線に見せる。1枚着くたびに音を鳴らす（sound.ts で間引く）。
 */
function fly(from: Element, to: Element, amount: number, volume: number) {
  // 位置とトークンは、要素を足す前にまとめて読む（足したあとに読むと、そのたびに配置を計算し直させる）
  const a = centerOf(from);
  const b = to.getBoundingClientRect();
  const dx = b.left + b.width / 2 - a.x;
  const dy = b.top + b.height / 2 - a.y;
  const lift = Math.min(-60, dy / 2 - 40);
  // 山の目印は大きさがないので、山のチップの大きさに縮める。トレイへ戻すときはトレイのチップの大きさにする
  const end = b.width / length("--flying-chip") || 0.55;
  const time = duration("--dur-chip-flight");
  const stagger = duration("--dur-chip-stagger");
  const [rise, fall] = [easing("--ease-throw"), easing("--ease-fall")];
  const count = flightChips(amount);
  const flights = Array.from({ length: count }, async (_, i) => {
    const outer = document.createElement("div");
    const chip = document.createElement("div");
    outer.className = "flying";
    outer.style.left = `${a.x}px`;
    outer.style.top = `${a.y}px`;
    chip.className = `chip-face chip-${amount}`;
    outer.appendChild(chip);
    document.body.appendChild(outer);
    const timing = { duration: time, delay: i * stagger, fill: "both" } as const;
    outer.animate([{ transform: "translateX(0)" }, { transform: `translateX(${dx}px)` }], timing);
    const done = chip
      .animate(
        [
          { transform: "translateY(0) scale(1)", easing: rise },
          { transform: `translateY(${lift}px) scale(1.1)`, offset: 0.45, easing: fall },
          { transform: `translateY(${dy}px) scale(${end})` },
        ],
        timing,
      )
      .finished.then(async () => {
        playChip(volume);
        return outer.animate([{ opacity: 1 }, { opacity: 0, scale: "0.8" }], 90).finished;
      })
      .catch(() => {
        // 要素を消して取り消された動き（finished が AbortError になる）は、何もしない
      });
    return done.then(() => outer.remove());
  });
  return { firstAt: time, stagger, count, landed: Promise.all(flights) };
}

/** カードの山の、自チームの次のチップが積まれる場所（まだ山がなければ、最初のチップが立つ列の足もと。ChipPile）。 */
const landingOf = (card: Element) => card.querySelector(".pile-land");

/**
 * 置いたチップ（`opId`）をトレイから自チームの山へ飛ばす。山に積む絵は、飛んだチップが1枚着くたびに1枚ずつ弾んで現れる。
 * 呼ぶのはチップを置いた直後（山にはまだ描かれていない）。
 */
export function flyBet(card: Element, opId: string, amount: Chip): void {
  const from = document.querySelector(".chip[data-selected]");
  const to = landingOf(card);
  if (prefersReducedMotion() || !from || !to) {
    playChip();
    return;
  }
  const start = performance.now();
  const settle = {
    duration: duration("--dur-chip-settle"),
    easing: easing("--ease-settle"),
    fill: "backwards",
  } as const;
  const { firstAt, stagger, count, landed } = fly(from, to, amount, 1);
  inFlight.set(opId, landed);
  // 山のチップ（額面の枚数の絵）は、このあとの描画で足される。描かれた次のコマで、1枚ずつ飛んだチップが着くまで隠す
  requestAnimationFrame(() => {
    const late = performance.now() - start;
    for (const [i, chip] of card.querySelectorAll(`.pile-chip[data-key="${opId}"]`).entries()) {
      chip.animate(SETTLE, { ...settle, delay: Math.max(0, firstAt + i * stagger - late) });
    }
  });
  void landed.then(() => {
    inFlight.delete(opId);
    performance.measure("effect:bet-flight", { start, detail: { particles: count, kept: count, renderer: "dom" } });
  });
}

/**
 * カードの上のチップを手元（トレイの同じ額面のチップ）へ飛ばして戻す。取り消し、却下、つなぎ直しで届いていなかったとき。
 * まだ飛んでいる途中なら、着いてから戻す。
 */
export function flyBack({ opId, wordId, amount }: { opId: string; wordId: string; amount: number }): void {
  void (inFlight.get(opId) ?? Promise.resolve()).then(() => {
    const card = document.querySelector(`[data-word="${wordId}"]`);
    const from = card && landingOf(card);
    const to = document.querySelector(`.tray .chip-${amount}`);
    if (prefersReducedMotion() || !from || !to) return;
    fly(from, to, amount, 0.4);
  });
}
