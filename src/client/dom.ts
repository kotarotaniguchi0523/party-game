/** 画面を読み、画面のタップを聞く小さな道具。演出、受け皿、画面の切り替え、経路の移動から使う。 */
import * as atoms from "./device-atoms";
import { deviceStore } from "./store";

// 「動きを減らす」をブラウザで動き出したときから見張り続ける（このファイルは経路 src/router.tsx が読み込む）。見張っていない
// atom は前に読んだ値を返すので、見張らないと、画面が読んでいないあいだに設定を変えたとき古い値を読む
const unwatch =
  typeof window === "undefined"
    ? undefined
    : deviceStore.sub(atoms.reducedMotion, () => {
        // 値を新しくしておくだけで、知らせを受けてすることはない
      });
// 開発中にこのファイルを差し替えたら、前の見張りを外す（差し替えるたびに見張りが増えない）
import.meta.hot?.dispose(() => unwatch?.());

/**
 * 端末で「動きを減らす」がオンになっている。演出を出さずに結果だけを見せる。React の外（画面の切り替え、経路の移動、
 * チップの飛び方）が読む。値は atoms.reducedMotion で、端末の設定なので deviceStore から読む（React の画面は hooks.ts の useReducedMotion）。
 */
export const prefersReducedMotion = (): boolean => deviceStore.get(atoms.reducedMotion);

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

/** 動き出す前に `field` の欄に打った文字と、<main> の中に入力の的があるか。 */
export function touchedBeforeStart(field: string): { typed: string; focused: boolean } {
  if (typeof document === "undefined") return { typed: "", focused: false };
  const main = document.querySelector("main");
  const { activeElement } = document;
  const typed = document.querySelector<HTMLInputElement>(`input[name="${field}"]`)?.value ?? "";
  return { typed, focused: main !== null && activeElement !== main && main.contains(activeElement) };
}

/** `field` の欄の文字を書き直す。 */
export function showField(field: string, value: string): void {
  const input = document.querySelector<HTMLInputElement>(`input[name="${field}"]`);
  if (input) input.value = value;
}
