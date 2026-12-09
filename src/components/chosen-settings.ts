/**
 * ゲーム設定の札（SettingsFields）のうち、選ばれている札を読む。札（radio）の name は項目の名前にしてある。
 */
import { BET_SECONDS, INITIAL_COINS, SONG_COUNTS } from "../shared/rules";
import type { Settings } from "../shared/rules";

/** 札を探すところ（ページの要素）。 */
export type Root = Pick<HTMLElement, "querySelector">;

/** `root` の中で、項目 `name` の選ばれている札の値。選ばれていないか、選べない値なら `now`。 */
function picked<T extends number>(root: Root, name: keyof Settings, options: readonly T[], now: T): T {
  const value = root.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value;
  return options.find((option) => String(option) === value) ?? now;
}

/**
 * `root` の中で選ばれている札を、いまの設定 `now` に重ねたもの（選ばれていない項目は `now` のまま）。
 * 事前生成した HTML のうち（動き出す前）に押した札は、ブラウザが札に印を付けるだけで設定には入らないので、動き出したときに拾う。
 */
export const chosenIn = (root: Root, now: Settings): Settings => ({
  initialCoins: picked(root, "initialCoins", INITIAL_COINS, now.initialCoins),
  songCount: picked(root, "songCount", SONG_COUNTS, now.songCount),
  betSeconds: picked(root, "betSeconds", BET_SECONDS, now.betSeconds),
});
