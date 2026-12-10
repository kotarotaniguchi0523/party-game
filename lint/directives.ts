/**
 * ファイルの文字から lint を外す行を拾う（lint の外から数えるので、外す行で止められない）。
 * test/meta/disables.test.ts と、エージェントのフック（scripts/agent-guard.ts）が使う。
 */
import { disabledRules } from "./party.ts";

/** 外す行の1つの規則（"*" は全部）と、行に書いた理由（` -- ` の後ろ。なければ空）。 */
export type Directive = { line: number; rule: string; reason: string };

/** ` -- ` の後ろの理由。 */
const reasonOf = (body: string) =>
  (/\s--\s*(?<reason>[\s\S]*?)\s*$/u.exec(body)?.groups?.reason ?? "").replaceAll(/\s*\n\s*\*?\s*/gu, " ");

export function directivesIn(text: string): Directive[] {
  return [...text.matchAll(/\/\/(?<line>[^\n]*)|\/\*(?<block>[\s\S]*?)\*\//gu)].flatMap((match) => {
    const body = match.groups?.line ?? match.groups?.block ?? "";
    const line = text.slice(0, match.index).split("\n").length;
    return (disabledRules(body) ?? []).map((rule) => ({ line, rule, reason: reasonOf(body) }));
  });
}
