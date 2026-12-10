/**
 * リポジトリの決まりを確かめるテストの言い方。落ちたときの文は lint/say.ts の形（[ID] 何が違反か。なぜ: …。代わりに: …）にする。
 * expect(違反の一覧, explain(文)).toEqual([]) か expect(成り立つか, explain(文)).toBe(true) と書く。
 */
import { say } from "../../lint/say.ts";

/** 決まりの文。 */
export type RuleText = { id: string; what: string; why: string; instead: string };

/** expect の2つめの引数にする文。 */
export function explain(text: RuleText): string {
  return say(text.id, text.what, text.why, text.instead);
}
