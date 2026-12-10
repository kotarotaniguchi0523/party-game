import { memo, useEffect, useEffectEvent, useMemo, useRef } from "react";
import type { CSSProperties } from "react";
import { onTap } from "../client/dom";
import { useReducedMotion } from "../client/hooks";
import { playJingle } from "../client/effects/sound";
import { COIN_DROP, COIN_FALL, layoutSpill } from "../client/spill-layout";
import type { SpillItem } from "../client/spill-layout";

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

/** 受け皿 `element` に払い出しを注ぐ（見えたら始め、タップか画面を隠したら積み終わった形まで早送りする）。片付ける関数を返す。 */
function watchPour(element: HTMLDivElement, still: () => boolean, seconds: number, level: number): () => void {
  // 片付けはこの1つで止める（見張り、タップ、画面の切り替え、音）
  const done = new AbortController();
  // 注ぎ始める。進み具合は描き直しで変わらない飾りなので、React の状態にせず受け皿の data-pour を直に書き換える
  const begin = () => {
    element.dataset.pour = "pouring";
    if (still()) return;
    const finish = () => {
      for (const animation of element.getAnimations({ subtree: true })) animation.finish();
    };
    // 見えてから画面を隠すまでのあいだに始まったら（ほかのアプリへ移った）、音も動きもなしに積み終わった形にする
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
    // 受け皿まで送るスクロールや、前の演出を終わらせたタップでは早送りしない
    const untap = onTap(settle);
    document.addEventListener("visibilitychange", hide, { signal: done.signal });
    done.signal.addEventListener("abort", () => {
      untap();
      stopSound();
    });
  };
  if (element.dataset.pour === "pouring") {
    begin();
    return () => done.abort();
  }
  // 前の演出が終わってから、受け皿の半分が画面に入るのを見張る。画面を隠しているあいだは画面に入らないので、
  // 前の演出が隠れて終わっても、戻って受け皿が見えてから注ぐ
  // （隠しているあいだに見逃した払い出しを、戻ったときに見せる。演出の runner と違い、止まっていた途中から動かすのではない）
  const observer = new IntersectionObserver(
    // 知らせが遅れると、同じ受け皿の知らせが古い順にいくつか届くので、どれか1つでも半分入っていればよい
    (entries) => {
      if (!entries.some(({ intersectionRatio }) => intersectionRatio >= 0.5)) return;
      observer.disconnect();
      begin();
    },
    // 半分をまたいだ知らせが 0.5 にわずかに届かなくても、もっと入ったときにまた知らせが来るよう、刻みを置く
    { threshold: [0.5, 0.75, 1] },
  );
  observer.observe(element);
  done.signal.addEventListener("abort", () => observer.disconnect());
  return () => done.abort();
}

/**
 * 結果の画面のいちばん下の受け皿。パチンコの下皿のように、払い出した金貨の柱と寝た金貨を並べて残す（画面の下の端には貼りつけない）。
 * 置き方は spill-layout.ts の layoutSpill（`level` は山の大きさ 1〜5）。`pour` が false なら、積み終わった形で出す。
 * `pour` が true なら、`started` になってから受け皿の半分が画面に入るまで何も見せず（見えないところで注がない）、
 * 入ったら真ん中の上の払い出し口からジャラジャラと注ぎ、柱が1枚ずつ伸びていくのを見せる（動きは styles の .spill。ここは音と早送りだけ）。
 * 注ぎ始めてからどこかをタップするか、画面を隠したら、積み終わった形まで早送りする（スクロールでは早送りしない）。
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
  // 注ぎ始めるときの設定で決める（注いでいる途中や積み終えたあとに設定を変えても、注ぎ直さない）
  const reducedMotion = useReducedMotion();
  const still = useEffectEvent(() => reducedMotion);
  useEffect(() => {
    if (!pour || !started) return;
    return watchPour(host.current!, still, seconds, level);
  }, [pour, started, seconds, level]);
  return (
    <div
      className="spill"
      ref={host}
      aria-hidden
      // 払い出しの進み具合（styles の data-pour）。払い出しを見せないときはなし（積み終わった形）。
      // `waiting` は前の演出（コインの雨、最終結果の紙吹雪）が終わるのと、受け皿が画面に入るのを待つあいだで、まだ何も見せない。
      // 注ぎ始めたら、上の effect が `pouring`（払い出し口から金貨を注ぎ、柱を1枚ずつ積み上げる。積み終わったら、そのまま残す）にする
      data-pour={pour ? "waiting" : undefined}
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
