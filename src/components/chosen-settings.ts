/**
 * ゲーム設定の札（SettingsFields）のうち、選ばれている札を読む。札（radio）の name は項目の名前にしてある。
 */
import { BET_SECONDS, INITIAL_COINS, SONG_COUNTS } from "../shared/rules";
import type { Settings } from "../shared/rules";

/** 札を探すところ（ページの要素）。 */
export type Root = Pick<HTMLElement, "querySelector">;

/** 札の値（文字）に当たる選択肢。選べない値なら undefined。SettingsFields が押された札を読むのにも使う。 */
export const optionOf = <T extends number>(options: readonly T[], value: string | undefined): T | undefined =>
  options.find((option) => String(option) === value);

/** `root` の中で、項目 `name` の選ばれている札の値。選ばれていないか、選べない値なら `now`。 */
function picked<T extends number>(root: Root, name: keyof Settings, options: readonly T[], now: T): T {
  return optionOf(options, root.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value) ?? now;
}

/**
 * `root` の中で選ばれている札を、いまの設定 `now` に重ねたもの（選ばれていない項目は `now` のまま）。
 * 事前生成した HTML のうち（動き出す前）に押した札は、ブラウザが札に印を付けるだけで設定には入らないので、動き出したときに拾う。
 * どの項目も `now` と同じなら `now` をそのまま返す（たいていは何も押していないので、描き直さずに済む）。
 */
export function chosenIn(root: Root, now: Settings): Settings {
  const chosen: Settings = {
    initialCoins: picked(root, "initialCoins", INITIAL_COINS, now.initialCoins),
    songCount: picked(root, "songCount", SONG_COUNTS, now.songCount),
    betSeconds: picked(root, "betSeconds", BET_SECONDS, now.betSeconds),
  };
  const keys = Object.keys(chosen) as (keyof Settings)[];
  return keys.every((key) => chosen[key] === now[key]) ? now : chosen;
}
