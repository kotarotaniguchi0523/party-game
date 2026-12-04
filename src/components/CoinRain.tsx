import { useEffect, useRef } from "react";
import type { WinTier } from "../client/atoms";
import type { CoinRain as Rain } from "../client/effects/coins";
import { playCoin, playJingle } from "../client/effects/sound";

/** ジャラジャラの長さ（秒）と、1秒あたりのコインの音の数。 */
const JINGLE: Record<Exclude<WinTier, "none">, [number, number]> = {
  small: [1.2, 14],
  medium: [2.6, 24],
  large: [4, 40],
  jackpot: [4.5, 44],
};

/**
 * 結果発表のコインの演出。PixiJS は初めて要るときに読み込む。
 * canvas はタップを通すので、下の文字やボタンを押せる。どこかをタップしたら早送りする。
 */
export function CoinRain({ tier }: { tier: WinTier }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (tier === "none") {
      playCoin();
      return;
    }
    const stopSound = playJingle(...JINGLE[tier]);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return stopSound;

    let rain: Rain | undefined;
    let gone = false;
    const origins = [...document.querySelectorAll('[data-hit="true"]')].map((element) => {
      const rect = element.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    import("../client/effects/coins")
      .then(({ rainCoins }) => (gone ? undefined : rainCoins(host.current!, tier, origins)))
      .then((started) => {
        if (gone) started?.destroy();
        else rain = started;
      })
      // WebGL が使えない端末では演出なしで続ける
      .catch(() => {});
    const skip = () => {
      rain?.skip();
      stopSound();
    };
    addEventListener("pointerdown", skip, { capture: true });
    return () => {
      gone = true;
      rain?.destroy();
      stopSound();
      removeEventListener("pointerdown", skip, { capture: true });
    };
  }, [tier]);
  return <div className="coin-layer" ref={host} aria-hidden data-tier={tier} />;
}
