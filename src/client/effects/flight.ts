import type { Chip } from "../../shared/rules";
import { duration, easing } from "../tokens";
import { playChip } from "./sound";

/** 端末で「動きを減らす」がオンになっている。演出を出さずに結果だけを見せる。 */
export const prefersReducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** 要素の真ん中（画面の座標）。 */
export function centerOf(element: Element) {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/**
 * 額面ごとに飛ばすチップの枚数。額が大きいほど多く、間を空けて続けて飛ばし、次々に積まれていくように見せる。
 * 10 は1枚、50 は2枚、100 は3枚、500 は5枚。いちばん大きい 500 でも、最後の1枚が 0.6 秒ほどで着く。
 */
const FLIGHT_CHIPS: Record<Chip, number> = { 10: 1, 50: 2, 100: 3, 500: 5 };
const flightChips = (amount: number) => FLIGHT_CHIPS[amount as Chip] ?? 1;
/** 飛んでいるチップの直径（px、styles の .flying > .chip-face）。 */
const FLYING_PX = 38;
/** 山のチップが着いたときの弾み。山の子は styles で translate: -50% 0 に置いてあるので、それに重ねる。 */
const SETTLE: Keyframe[] = [
  { opacity: 0, translate: "-50% -6px", scale: "1.15 0.8" },
  { opacity: 1, translate: "-50% 1px", scale: "0.92 1.08", offset: 0.55 },
  { opacity: 1, translate: "-50% 0", scale: "1" },
];

/** 賭けたチップの飛び終わり。却下されたチップは、飛び終わってから手元へ戻す。 */
const inFlight = new Map<string, Promise<void>>();

/**
 * チップを `count` 枚、少しずつ間を空けて弧を描いて飛ばす。要素を足して Web Animations で動かし、着いたら沈めて消す。
 * 横は等速、縦は上がってから落ちる2段にして放物線に見せる。1枚着くたびに音を鳴らす（sound.ts で間引く）。
 */
function fly(from: Element, to: Element, amount: number, volume: number) {
  const a = centerOf(from);
  const b = centerOf(to);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lift = Math.min(-60, dy / 2 - 40);
  // 山の目印は大きさがないので、山のチップの大きさに縮める。トレイへ戻すときはトレイのチップの大きさにする
  const end = to.getBoundingClientRect().width / FLYING_PX || 0.55;
  const time = duration("--dur-chip-flight");
  const stagger = duration("--dur-chip-stagger");
  const count = flightChips(amount);
  const flights = Array.from({ length: count }, (_, i) => {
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
          { transform: "translateY(0) scale(1)", easing: easing("--ease-throw") },
          { transform: `translateY(${lift}px) scale(1.1)`, offset: 0.45, easing: easing("--ease-fall") },
          { transform: `translateY(${dy}px) scale(${end})` },
        ],
        timing,
      )
      .finished.then(() => {
        playChip(volume);
        return outer.animate([{ opacity: 1 }, { opacity: 0, scale: "0.8" }], 90).finished;
      })
      .catch(() => {});
    return done.then(() => outer.remove());
  });
  return { landAt: time + (count - 1) * stagger, count, landed: Promise.all(flights).then(() => {}) };
}

/** カードの上の、そのチームの次のチップが積まれる場所。まだ山がなければカードの上の辺。 */
const landingOf = (card: Element, teamId: string) => {
  const pile = card.querySelector(".pile");
  return pile?.querySelector(`[data-pile-team="${teamId}"]`) ?? pile;
};

/**
 * 置いたチップ（`opId`）をトレイから自チームの山へ飛ばす。山に積むチップは、最後の1枚が着いたときに弾んで現れる。
 * 呼ぶのはチップを置いた直後（山にはまだ描かれていない）。
 */
export function flyBet(card: Element, teamId: string, opId: string, amount: Chip) {
  const from = document.querySelector(".chip[data-selected]");
  const to = landingOf(card, teamId);
  if (prefersReducedMotion() || !from || !to) return playChip();
  const start = performance.now();
  const { landAt, count, landed } = fly(from, to, amount, 1);
  inFlight.set(opId, landed);
  // 山のチップは、このあとの描画で足される。描かれた次のコマで、着くまで隠す
  requestAnimationFrame(() => {
    card.querySelector(`.pile-chip[data-key="${opId}"]`)?.animate(SETTLE, {
      delay: Math.max(0, landAt - (performance.now() - start)),
      duration: duration("--dur-chip-settle"),
      easing: easing("--ease-settle"),
      fill: "backwards",
    });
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
export function flyBack({
  opId,
  wordId,
  teamId,
  amount,
}: {
  opId: string;
  wordId: string;
  teamId: string;
  amount: number;
}) {
  void (inFlight.get(opId) ?? Promise.resolve()).then(() => {
    const card = document.querySelector(`[data-word="${wordId}"]`);
    const from = card && landingOf(card, teamId);
    const to = document.querySelector(`.tray .chip-${amount}`);
    if (prefersReducedMotion() || !from || !to) return;
    fly(from, to, amount, 0.4);
  });
}
