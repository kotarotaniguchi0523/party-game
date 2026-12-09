import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { prefersReducedMotion } from "../client/dom";
import { playJingle } from "../client/effects/sound";
import { COIN_DROP, COIN_FALL, layoutSpill } from "../client/spill-layout";
import type { SpillItem } from "../client/spill-layout";

/**
 * 払い出しの進み具合（styles の data-pour）。払い出しを見せないときは null（積み終わった形）。
 * `waiting` は前の演出（コインの雨、最終結果の紙吹雪）が終わるのと、受け皿が画面に入るのを待つあいだで、まだ何も見せない。
 * `pouring` は払い出し口から金貨を注ぎ、柱を1枚ずつ積み上げているところ（積み終わったら、そのまま残す）。
 */
function pourOf(pour: boolean, pouring: boolean) {
  if (!pour) return null;
  return pouring ? "pouring" : "waiting";
}

function Item({ item }: { item: SpillItem }) {
  const place = { "--x": item.x, "--y": item.y, "--at": item.at };
  if (item.kind === "pillar") {
    return (
      <i
        className="hoard-pillar spill-pillar"
        style={{ ...place, "--n": item.n, "--grow": item.grow, "--drops": item.drops } as CSSProperties}
      />
    );
  }
  return <i className="hoard-coin spill-coin" style={{ ...place, "--r": `${item.rotation}deg` } as CSSProperties} />;
}

/**
 * 結果の画面の受け皿。パチンコの下皿のように結果の下に置き（画面の下には貼りつけない）、払い出した金貨の柱と寝た金貨を並べて残す。
 * 置き方は spill-layout.ts の layoutSpill（`level` は山の大きさ 1〜5）。`pour` が false なら、積み終わった形で出す。
 * `pour` が true なら、`started` になり、受け皿の半分が画面に入るまで何も見せず（結果の下にあるので、見えないところで注がない）、
 * そろったら真ん中の上の払い出し口からジャラジャラと注ぎ、柱が1枚ずつ伸びていくのを見せる（動きは styles の .spill。ここは音と早送りだけ）。どこかをタップするか、画面を隠したら、積み終わった形まで早送りする。
 * 動きを減らす設定では、注がずに積み終わった形で出す。飾りなので読み上げず、タップも通す。
 */
export const CoinSpill = memo(function CoinSpill({
  seed,
  level,
  pour = false,
  started = false,
}: {
  seed: string;
  level: number;
  pour?: boolean;
  started?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const { items, height, seconds } = useMemo(() => layoutSpill(seed, level), [seed, level]);
  // 一度でも半分が画面に入ったか。注ぐ前だけ見張る
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!pour || seen) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setSeen(true);
      },
      { threshold: 0.5 },
    );
    observer.observe(host.current!);
    return () => observer.disconnect();
  }, [pour, seen]);
  const pouring = pour && started && seen;
  useEffect(() => {
    if (!pouring || prefersReducedMotion()) return;
    const element = host.current!;
    const finish = () => {
      for (const animation of element.getAnimations({ subtree: true })) animation.finish();
    };
    // 画面を隠しているあいだに始まったら（前の演出の途中でほかのアプリへ移った）、音も動きもなしに積み終わった形にする
    if (document.visibilityState === "hidden") {
      finish();
      return;
    }
    // 大きい山ほど、注ぐ音を密にする
    const stopSound = playJingle(seconds, 10 + level * 6);
    const settle = () => {
      finish();
      stopSound();
    };
    // 注いでいるあいだに画面を隠したら、戻ったときに続きを見せず、積み終わった形にしておく（演出の runner と同じ）
    const hide = () => {
      if (document.visibilityState === "hidden") settle();
    };
    addEventListener("pointerdown", settle, { capture: true });
    document.addEventListener("visibilitychange", hide);
    return () => {
      removeEventListener("pointerdown", settle, { capture: true });
      document.removeEventListener("visibilitychange", hide);
      stopSound();
    };
  }, [pouring, seconds, level]);
  return (
    <div
      className="spill"
      ref={host}
      aria-hidden
      data-pour={pourOf(pour, pouring)}
      style={
        {
          "--spill-height": height,
          "--seconds": seconds,
          "--coin-drop": COIN_DROP,
          "--coin-fall": COIN_FALL,
        } as CSSProperties
      }
    >
      {pour && <i className="spill-spout" />}
      {items.map((item) => (
        <Item key={item.key} item={item} />
      ))}
    </div>
  );
});
