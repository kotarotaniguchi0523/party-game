import { lazy, useEffect, useEffectEvent } from "react";
import type { ComponentType, LazyExoticComponent } from "react";
import { reportProblem } from "../client/reporter";
import tutorialCss from "../styles/tutorial.css?url";
import type { TutorialProps } from "./Tutorial";

/** 遊び方のアニメを出す部品。読めなかったときは `onUnavailable` を呼ぶ。 */
type LazyTutorialProps = TutorialProps & { onUnavailable: () => void };

/** 開くときに読み込む部品と、読めなかったか。 */
type LazyTutorial = { View: LazyExoticComponent<ComponentType<LazyTutorialProps>>; failed: () => boolean };

/**
 * 見た目（tutorial.css）を先に読んでおき、読めたかを返す。Tutorial が置く stylesheet の link は、読めなくても React が
 * 画面を出してしまう（見た目のない作り物がトップを覆う）ので、読めなかったら JS と同じく読めなかったことにする。
 * 読めなかったことは link の error として listenPage（src/client/report.ts）が知らせるので、ここでは知らせない。
 * 読み終えたら link は外す（読んだ CSS はブラウザが覚えていて、Tutorial の link がそれを使う）。
 */
const preloadStyle = async (href: string) =>
  new Promise<boolean>((resolve) => {
    const link = document.createElement("link");
    link.rel = "preload";
    link.as = "style";
    link.href = href;
    const settle = (loaded: boolean) => () => {
      link.remove();
      resolve(loaded);
    };
    link.addEventListener("load", settle(true));
    link.addEventListener("error", settle(false));
    document.head.appendChild(link);
  });

/** これだけ待っても読み終えなければ、読めなかったことにする（「アニメで見る」を押したまま待たせ続けない）。 */
const LOAD_MS = 15_000;

/** `ms` たったら null で終わる。 */
const timeout = async (ms: number) =>
  new Promise<null>((resolve) => {
    setTimeout(() => resolve(null), ms);
  });

/**
 * 遊び方のアニメを、開くときに読み込む部品（`View`）を作る（見たことのある端末では、トップで読む JS と CSS を増やさない）。
 * 読めなかった（電波が切れた、版が変わった、LOAD_MS たっても読み終えない）ときは知らせて何も出さず、トップはそのまま使える。
 * React は読んだ結果を部品ごとに覚えるので、もう一度読むときは部品を作り直す。`failed()` は読めなかったか
 * （自動で開くのをやめたあとに読み終えて、`View` を出さないまま読めなかったと分かることがある）。
 */
export function lazyTutorial(): LazyTutorial {
  let failed = false;
  return {
    View: lazy(async (): Promise<{ default: ComponentType<LazyTutorialProps> }> => {
      try {
        // 読み込みが止まったまま終わらないこともある（電波が弱い）ので、待つ長さを決めておく
        const loaded = await Promise.race([
          Promise.all([import("./Tutorial"), preloadStyle(tutorialCss)]),
          timeout(LOAD_MS),
        ]);
        if (loaded?.[1]) return { default: loaded[0].Tutorial };
      } catch (error) {
        reportProblem({ kind: "chunk", error });
      }
      failed = true;
      return { default: Unavailable };
    }),
    failed: () => failed,
  };
}

/** 読めなかったときに `View` の代わりに出す。出たときに `onUnavailable` を呼び、何も描かない。 */
function Unavailable({ onUnavailable }: LazyTutorialProps): null {
  // 親が描き直して `onUnavailable` が作り直されても、呼び直さない（開発の StrictMode では、出し直すので2回呼ぶ）
  const unavailable = useEffectEvent(onUnavailable);
  useEffect(() => {
    unavailable();
  }, []);
  return null;
}
