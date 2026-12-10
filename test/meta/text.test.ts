/**
 * 文の決まり（コメントの量と言い回し、消した文書への参照、AGENTS.md の大きさと形）。
 */
import { describe, expect, it } from "vite-plus/test";
import { readLock } from "./locks.ts";
import { explain } from "./rule.ts";
import { agentsBytes, agentsLines, commentBytes, deadRefs, ruleComments } from "./sources.ts";

/** 鍵より減ったら鍵も下げてもらう幅（バイト）。小さな書き直しのたびに鍵を直さなくてよいように。 */
const SHRINK_SLACK = 1024;

describe("コメント", () => {
  const lock = readLock("comment-budget.json") as { bytes: number };

  it("src のコメントの合計は、鍵（test/locks/comment-budget.json）より増えない", () => {
    // Act
    const bytes = commentBytes();

    // Assert
    expect(
      bytes,
      explain({
        id: "meta/comment-budget",
        what: `src のコメントが ${bytes} バイトで、鍵の ${lock.bytes} バイトを超えた`,
        why: "コメントは確かめられず、コードと食い違っても誰も気づかない。決まりを書くと読まれずに残る",
        instead:
          "決まりは検査に、振る舞いはテストの名前に、意味は関数や変数の名前にして、コメントは機械で言えない「なぜ」だけを1行にする（例: src/client/tokens.ts）",
      }),
    ).toBeLessThanOrEqual(lock.bytes);
  });

  it("コメントを減らしたら、鍵も下げる", () => {
    // Act
    const bytes = commentBytes();

    // Assert
    expect(
      lock.bytes - bytes,
      explain({
        id: "meta/comment-budget",
        what: `src のコメントが ${bytes} バイトに減ったのに、鍵が ${lock.bytes} バイトのまま`,
        why: "鍵を下げないと、あとで同じだけ増やしても気づけない",
        instead:
          "鍵の bytes をいまの数にする（node scripts/print-locks.ts commentBytes。例: test/locks/comment-budget.json）",
      }),
    ).toBeLessThanOrEqual(SHRINK_SLACK);
  });

  it("決まりの言い回し（てはいけない、ここにだけ置く など）のコメントは、ファイルごとに鍵より増えない", () => {
    // Arrange
    const counted = readLock("rule-comments.json") as Record<string, number>;

    // Act
    const grown = Object.entries(ruleComments()).flatMap(([file, count]) =>
      count > (counted[file] ?? 0) ? [`${file}: ${count}（鍵は ${counted[file] ?? 0}）`] : [],
    );

    // Assert
    expect(
      grown,
      explain({
        id: "meta/no-rule-comments",
        what: `コメントに決まりを書いた（${grown.join("、")}）`,
        why: "コメントの決まりは読まれず、破っても何も落ちない",
        instead:
          "決まりは lint、型、テストのどれかにして、落ちたときの文に理由を書く（例: test/meta/rule.ts）。振る舞いの説明なら言い回しを変える",
      }),
    ).toEqual([]);
  });
});

describe("文書", () => {
  it("消した文書（デザインドック、棚卸しの記録）とその節を指さない", () => {
    // Act
    const refs = deadRefs();

    // Assert
    expect(
      refs,
      explain({
        id: "meta/dead-refs",
        what: `消した文書を指している（${refs.join("、")}）`,
        why: "指した先がないので、読む人は確かめられず、古い決まりを正しいと思い込む",
        instead:
          "指すのをやめ、要るなら要件の節（docs/requirements.md）かコードの場所を書く（例: src/client/room-link.ts）",
      }),
    ).toEqual([]);
  });

  it("AGENTS.md は 1.5KB 以下", () => {
    // Act
    const bytes = agentsBytes();

    // Assert
    expect(
      bytes,
      explain({
        id: "meta/agents-budget",
        what: `AGENTS.md が ${bytes} バイトある`,
        why: "長い文書は読み飛ばされ、機械で確かめられる決まりを文で持つと、検査と食い違っても気づけない",
        instead: "機械で確かめられる決まりは検査にして、AGENTS.md の行を消す（例: test/meta/text.test.ts）",
      }),
    ).toBeLessThanOrEqual(1536);
  });

  it("AGENTS.md の箇条書きは、機械で確かめられない判断（判断: で始まる行）だけ", () => {
    // Arrange: 依存の除外の行は、AGENTS.md とテスト（deps/release-age-exclude）の食い違いを人が決めるまで、そのまま残す
    const undecided = new Set([
      "- pnpm の `minimumReleaseAge`（既定の1日）を緩めない。`pnpm-workspace.yaml` の `minimumReleaseAgeExclude` にも足さない。待ちが明けていない版は使わない。",
    ]);

    // Act
    const others = agentsLines().filter((line) => !line.startsWith("- 判断: ") && !undecided.has(line));

    // Assert
    expect(
      others,
      explain({
        id: "meta/agents-budget",
        what: `AGENTS.md に判断でない行がある（${others.join("、")}）`,
        why: "機械で確かめられる決まりを文で持つと、検査と二重になり、片方だけ直される",
        instead: "検査にして行を消す。機械で確かめられない判断なら「判断: 」で始める（例: AGENTS.md）",
      }),
    ).toEqual([]);
  });
});
