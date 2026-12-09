/**
 * 端末の設定の atom。Jotai の既定の store（getDefaultStore）に置き、ルームの外でも、ルームを出入りしても同じものを読む。
 * ルームの atom（atoms.ts）とは分け、トップと経路（src/router.tsx）がルームの atom を読み込まないようにする
 * （atom は作るだけで読み込みに入り、トップの読み込みが重くなる）。使う側は `import * as atoms from "…/device-atoms"` で読む。
 */
import { atom } from "jotai/vanilla";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
/** 端末に「動きを減らす」を聞く。事前生成（サーバー）では聞けないので、減らさない。 */
const askReducedMotion = (): boolean => typeof matchMedia === "function" && matchMedia(REDUCED_MOTION).matches;
/** 見張っているあいだの「動きを減らす」。見張る前は null で、そのときは読むたびに端末に聞く。 */
const reducedMotionSetting = atom<boolean | null>(null);
reducedMotionSetting.onMount = (set) => {
  if (typeof matchMedia !== "function") return;
  const query = matchMedia(REDUCED_MOTION);
  // 見張り始めるまでは読むたびに端末に聞くので、変わったときだけ入れる
  const follow = () => set(query.matches);
  query.addEventListener("change", follow);
  return () => query.removeEventListener("change", follow);
};
/**
 * 端末で「動きを減らす」がオンになっている。演出を出さずに結果だけを見せる。設定を変えたら、読んでいる画面に知らせる。
 * 既定の store に置き、経路（src/router.tsx）がアプリのあいだずっと見張る。React の外（画面の切り替え、チップの飛び方）も
 * 既定の store から読む。
 */
export const reducedMotion = atom((get) => get(reducedMotionSetting) ?? askReducedMotion());
