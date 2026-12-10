/**
 * 検査の文の形。lint、テスト、フック、CI のどれも、この形で「何が違反か」「なぜ」「代わりに何を使うか」を出す。
 * 消した文書（AGENTS.md、コメント）の代わりに、エージェントはこの文を読む。
 */
export function say(id: string, what: string, why: string, instead: string): string {
  if (!/^[a-z]+\/[a-z0-9-]+$/u.test(id) || [what, why, instead].some((part) => part.trim() === "")) {
    throw new Error(`say: 検査の ID（領域/名前）と3つの文がそろっていない: ${id}`);
  }
  return `[${id}] ${what}。なぜ: ${why}。代わりに: ${instead}`;
}
