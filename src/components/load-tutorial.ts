import type { ComponentType } from "react";
import { reportProblem } from "../client/reporter";
import tutorialCss from "../styles/tutorial.css?url";
import type { TutorialProps } from "../client/tutorial";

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

/** `loading` の結果。投げたらサーバーへ知らせて null（待つのをやめたあとに投げても、知らせずに捨てない）。 */
async function reported<T>(loading: Promise<T>): Promise<T | null> {
  try {
    return await loading;
  } catch (error) {
    reportProblem({ kind: "chunk", error });
    return null;
  }
}

/**
 * 遊び方のアニメの部品と見た目を読み込む。読めなかったら（通信が切れた、待つ長さを過ぎた）null を返す。読み込みが投げたら
 * （待つ長さを過ぎたあとでも）サーバーへ知らせる。
 * トップが src/client/tutorial-atoms.ts の `tutorialLoader` に入れ、`tutorialView`（非同期の atom）が読む。画面は Suspense の中で読む。
 */
export async function loadTutorial(): Promise<ComponentType<TutorialProps> | null> {
  const loading = reported(Promise.all([import("./Tutorial"), preloadStyle(tutorialCss)]));
  // 読み込みが止まったまま終わらないこともある（電波が弱い）ので、待つ長さを決めておく
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), LOAD_MS);
  });
  const loaded = await Promise.race([loading, timedOut]);
  clearTimeout(timer);
  return loaded?.[1] ? loaded[0].Tutorial : null;
}
