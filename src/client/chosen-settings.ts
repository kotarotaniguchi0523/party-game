/**
 * ゲーム設定の札（SettingsFields）のうち、選ばれている札を読む。札（radio）の name は項目の名前にしてある。
 */
import { BET_SECONDS, INITIAL_COINS, optionOf, SONG_COUNTS } from "../shared/rules";
import type { Settings } from "../shared/rules";

/** 札を探すところ（ページの要素）。 */
export type Root = Pick<HTMLElement, "querySelector">;

type ChosenValue = (name: keyof Settings) => string | undefined;

function overlay(valueOf: ChosenValue, now: Settings): Settings {
  const chosen: Settings = {
    initialCoins: optionOf(INITIAL_COINS, valueOf("initialCoins")) ?? now.initialCoins,
    songCount: optionOf(SONG_COUNTS, valueOf("songCount")) ?? now.songCount,
    betSeconds: optionOf(BET_SECONDS, valueOf("betSeconds")) ?? now.betSeconds,
  };
  const keys = Object.keys(chosen) as (keyof Settings)[];
  return keys.every((key) => chosen[key] === now[key]) ? now : chosen;
}

/**
 * `root` の中で選ばれている札を、現在の設定 `now` に重ねたもの（選ばれていない項目は `now` のまま）。
 * 事前生成した HTML のうち（動き出す前）に押した札は、ブラウザが札に印を付けるだけで設定には入らないので、動き出したときに拾う。
 * どの項目も `now` と同じなら `now` をそのまま返す（たいていは何も押していないので、描き直さずに済む）。
 */
export function chosenIn(root: Root, now: Settings): Settings {
  return overlay((name) => root.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`)?.value, now);
}

/** 送ったフォーム `form` で選ばれている札を `now` に重ねたもの（ルームは画面に出ている札で作る）。 */
export function chosenInForm(form: FormData, now: Settings): Settings {
  return overlay((name) => {
    const value = form.get(name);
    return typeof value === "string" ? value : undefined;
  }, now);
}
