import { useEffectEvent, useLayoutEffect, useRef } from "react";
import type { JSX } from "react";
import type { WinTier } from "../client/results";
import { centerOf } from "../client/dom";
import { bindEffect, runEffect } from "../client/effects/runner";
import { playClink, playCoin, playJingle } from "../client/effects/sound";
import { useReducedMotion } from "../client/hooks";
import { formatCoins } from "./team";

const loadHit = async () => import("../client/effects/hit");

/** 段階ごとのジャラジャラの長さ（秒）と、1秒あたりのコインの音の数。噴き出して積もるあいだ鳴らす。 */
const JINGLE: Record<Exclude<WinTier, "none">, [number, number]> = {
  small: [1.2, 14],
  medium: [1.8, 24],
  large: [2.4, 40],
  jackpot: [2.8, 44],
};

/**
 * 結果発表のコインの演出。当たったカードから噴き出し、画面の下に積もってから、上の帯の自チームの残高へ流れ込む。
 * 残高は開示の前の額から、コインが着くたびに数え上げる（数字は DOM に直接書き、描き直しを起こさない）。
 * PixiJS は初めて要るときに読み込む。canvas はタップを通すので、下の文字やボタンを押せる。どこかをタップしたら早送りする。
 * 読み込めない、描けない、画面を離れた、のどれでも、残高は増えたあとの額で終わる。
 * 当たりの演出が終わったら（早送り、画面を隠した、描けない、残高の札がない、動きを減らす設定で流さないときも）`onSettled` を呼ぶ
 * （開発の StrictMode では2回呼ぶことがある）。
 * 外れ（`none`、チャリンと鳴らすだけ）と、画面を離れて片付けたときは呼ばない。
 */
export function CoinRain({
  tier,
  paid,
  onSettled,
}: {
  tier: WinTier;
  paid: number;
  onSettled?: () => void;
}): JSX.Element {
  const host = useRef<HTMLDivElement>(null);
  const settled = useEffectEvent(() => onSettled?.());
  // 始めるときの設定で決める（流している途中で設定を変えても、流し直さない）
  const reducedMotion = useReducedMotion();
  const still = useEffectEvent(() => reducedMotion);
  // 開示の前の額を見せてから数え上げるので、描いた直後（画面に出る前）に始める
  // 音は片付けで止める（開発の StrictMode で effect を2回流しても、2回は鳴らさない）
  useLayoutEffect(() => {
    if (tier === "none") return playCoin();
    const stopSound = playJingle(...JINGLE[tier]);
    const badge = document.querySelector<HTMLElement>(".standing[data-mine] .standing-coins");
    if (still() || !badge) {
      settled();
      return stopSound;
    }
    // 終わりの形はいつも、いま描かれている残高（data-coins）
    const credit = (fraction: number) => {
      const now = Number(badge.dataset.coins);
      badge.textContent = formatCoins(fraction >= 1 ? now : Math.round(now - paid * (1 - fraction)));
    };
    credit(0);
    // 読み込みが済む前に画面を離れても、用意した canvas を片付けられるよう、置き場所は先に取っておく
    const layer = host.current!;
    const target = {
      origins: [...document.querySelectorAll('[data-hit="true"]')].map((element) => centerOf(element)),
      ceiling: document.querySelector(".result-head, .song")?.getBoundingClientRect().bottom ?? 0,
      hand: centerOf(badge),
      credit,
      clink: playClink,
    };
    // 片付け（画面を離れた、開発の StrictMode の流し直し）で終わったときは、終わったと知らせない
    let leaving = false;
    const effect = runEffect(
      `hit-${tier}`,
      async () => loadHit().then(async ({ hitScene }) => hitScene(layer, tier, target)),
      () => {
        credit(1);
        if (!leaving) settled();
      },
    );
    const unbind = bindEffect(effect, stopSound);
    return () => {
      leaving = true;
      unbind();
      stopSound();
    };
  }, [tier, paid]);
  return <div className="coin-layer" ref={host} aria-hidden data-tier={tier} />;
}
