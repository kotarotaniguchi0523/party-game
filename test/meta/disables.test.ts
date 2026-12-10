/**
 * lint を外す行を、ファイルの文字のまま数える（lint の外から見るので、外す行で止められない）。
 * 外す行は lint/approvals.ts の disables と1つずつ組になる。
 */
import { describe, expect, it } from "vite-plus/test";
import { disables } from "../../lint/approvals.ts";
import { directivesIn } from "../../lint/directives.ts";
import { readText, repoFiles } from "../../scripts/repo-files.ts";
import { explain } from "./rule.ts";

/** 道具が作るファイル（手で書かない。外す行も道具が入れる）。 */
const GENERATED = new Set(["src/routeTree.gen.ts"]);

const CODE = /\.(?:[cm]?[jt]sx?)$/u;

const directives = repoFiles()
  .filter((file) => CODE.test(file) && !GENERATED.has(file))
  .flatMap((file) => directivesIn(readText(file)).map((directive) => ({ file, ...directive })));

/** file と rule の組ごとの数。 */
function countBy<T extends { file: string; rule: string }>(items: readonly T[]): Map<string, T[]> {
  const counts = new Map<string, T[]>();
  for (const item of items) {
    const key = `${item.file} ${item.rule}`;
    counts.set(key, [...(counts.get(key) ?? []), item]);
  }
  return counts;
}

describe("lint を外す行", () => {
  const found = countBy(directives);
  const approved = countBy(disables);

  it("外す行はどれも lint/approvals.ts の disables に行がある", () => {
    // Act
    const missing = [...found].flatMap(([key, each]) =>
      each
        .slice(approved.get(key)?.length ?? 0)
        .map((directive) => `${directive.file}:${directive.line} ${directive.rule}`),
    );

    // Assert
    expect(
      missing,
      explain({
        id: "meta/no-disable",
        what: "lint/approvals.ts に行のない外す行がある",
        why: "外した決まりはそこから誰も確かめない。lint を外すかどうかは人が決める",
        instead:
          "コードを直して外す行を消す。どうしても外すなら lint/approvals.ts の disables に file、rule、reason を書き、approvedBy と approvedAt を null にして人に承認を頼む",
      }),
    ).toEqual([]);
  });

  it("lint/approvals.ts の disables の行は、どれもいまある外す行を指す", () => {
    // Act
    const stale = [...approved].flatMap(([key, each]) =>
      each.slice(found.get(key)?.length ?? 0).map((entry) => `${entry.file} ${entry.rule}`),
    );

    // Assert
    expect(
      stale,
      explain({
        id: "meta/stale-disable",
        what: "外す行がもうないのに lint/approvals.ts に残っている行がある",
        why: "残った承認は、あとで同じ所を黙って外せる穴になる",
        instead: "lint/approvals.ts の disables からその行を消す",
      }),
    ).toEqual([]);
  });

  it("外す行には、その行に理由を書く（-- の後ろ）", () => {
    // Act
    const silent = directives
      .filter((directive) => directive.reason === "")
      .map((directive) => `${directive.file}:${directive.line} ${directive.rule}`);

    // Assert
    expect(
      silent,
      explain({
        id: "meta/disable-reason",
        what: "理由のない外す行がある",
        why: "外した訳がその場になければ、読む人も承認する人も外してよいか決められない",
        instead: "外す行の後ろに -- と理由を書く（例: src/client/effects/stage.ts の resizeTo の上の行）",
      }),
    ).toEqual([]);
  });
});
