/**
 * オラクル（test/oracles）とミューテーションの決まり。法則は鍵（test/locks/laws.json）と比べて、黙って消したり
 * 弱めたりさせない。
 */
import { describe, expect, it } from "vite-plus/test";
import { exists, readText } from "../../scripts/repo-files.ts";
import { readLock } from "./locks.ts";
import { explain } from "./rule.ts";
import { gapsSources, gapsTargets, guardedCount, modelTests, oracleLaws, unguardedOracles } from "./sources.ts";

/** 抜けの検査（gaps）に入れないファイルと、その訳。 */
const GAPS_OUTSIDE: Record<string, string> = {
  "src/server/room/service/ports.ts": "型だけで、走る行がない",
  "src/server/room/service/room-log.ts": "ログに書く文を決めるだけ。test/room-log.test.ts が確かめる",
  "src/server/room/service/room-service.ts": "Durable Object の入口の I/O。test/room-service.test.ts が確かめる",
};

describe("オラクル", () => {
  it("どの oracleProperty も guarded を通す（較正が1つ以上ないと型が合わない）", () => {
    // Act
    const bare = unguardedOracles();

    // Assert
    expect(
      bare,
      explain({
        id: "test/calibration",
        what: `guarded を通さないオラクルがある（${bare.join("、")}）`,
        why: "較正（断るはずの壊し方）がないと、法則が間違った答えを断れるか分からない",
        instead:
          "oracleProperty(guarded({ … calibrations: [ … ] })) と書く（例: test/oracles/chip-layout.oracle.test.ts）",
      }),
    ).toEqual([]);
  });

  it("どのオラクルも、id と法則の文が読める形で書いてある", () => {
    // Act
    const read = Object.keys(oracleLaws()).length;

    // Assert
    expect(
      read,
      explain({
        id: "test/laws-lock",
        what: `id と法則の文を読めないオラクルがある（読めたのは ${read} 個）`,
        why: "読めない法則は鍵と比べられず、黙って変えても気付けない",
        instead:
          "法則の名前の次の行に、law: law(文) か law: { statement: 文 } と書く（例: test/oracles/tutorial.oracle.test.ts）",
      }),
    ).toBe(guardedCount());
  });

  it("鍵にある法則は消えず、文も変わらない", () => {
    // Arrange
    const lock = readLock("laws.json") as { oracles: Record<string, string>; models: string[] };
    const laws = oracleLaws();
    const models = modelTests();

    // Act
    const changed = [
      ...Object.entries(lock.oracles).flatMap(([id, law]) => (laws[id] === law ? [] : [id])),
      ...lock.models.filter((name) => !models.includes(name)),
    ];

    // Assert
    expect(
      changed,
      explain({
        id: "test/laws-lock",
        what: `法則が消えたか、文が変わった（${changed.join("、")}）`,
        why: "法則を消したり言い換えたりすると、テストを通すために決まりを弱めたのか、直したのかが見えない",
        instead:
          "法則はそのままにして本番のコードを直す。法則を変えるなら人に頼んで鍵（例: test/locks/laws.json）を変えてもらう",
      }),
    ).toEqual([]);
  });

  it("新しい法則は鍵に書いてある", () => {
    // Arrange
    const lock = readLock("laws.json") as { oracles: Record<string, string>; models: string[] };

    // Act
    const unlisted = [
      ...Object.keys(oracleLaws()).filter((id) => !(id in lock.oracles)),
      ...modelTests().filter((name) => !lock.models.includes(name)),
    ];

    // Assert
    expect(
      unlisted,
      explain({
        id: "test/laws-lock",
        what: `鍵に書いていない法則がある（${unlisted.join("、")}）`,
        why: "鍵にない法則は、あとで黙って消されても気付けない",
        instead: "node scripts/print-locks.ts laws の値を鍵に足す（例: test/locks/laws.json）",
      }),
    ).toEqual([]);
  });

  it("ルームの層と置き方の計算は、どれも抜けの検査（gaps の --source）に入っている", () => {
    // Act
    const sources = gapsSources();
    const missing = gapsTargets().filter((file) => !sources.includes(file) && !(file in GAPS_OUTSIDE));

    // Assert
    expect(
      missing,
      explain({
        id: "test/gaps-source",
        what: `抜けの検査に入っていないファイルがある（${missing.join("、")}）`,
        why: "入っていないファイルは、オラクルが通らない行があっても誰も気付かない",
        instead: "package.json の gaps の --source に足す（例: package.json）",
      }),
    ).toEqual([]);
  });

  it("抜けの検査の --source に並ぶファイルはある", () => {
    // Act
    const gone = gapsSources().filter((file) => !exists(file));

    // Assert
    expect(
      gone,
      explain({
        id: "test/gaps-source",
        what: `gaps の --source に、ないファイルがある（${gone.join("、")}）`,
        why: "ないファイルを並べると、検査しているつもりで何も見ていない",
        instead: "package.json の gaps の --source から消すか、名前を直す（例: package.json）",
      }),
    ).toEqual([]);
  });
});

describe("ミューテーションの受け入れ", () => {
  it("受け入れた生き残りには、どれも訳と、ある場所が書いてある", () => {
    // Arrange
    const accepted = JSON.parse(readText("mutator.accepted.json")) as Record<
      string,
      { reason?: string; where?: string }
    >;

    // Act
    const weak = Object.entries(accepted).flatMap(([key, { reason = "", where = "" }]) => {
      const file = where.split(":")[0] ?? "";
      return reason.trim().length >= 10 && exists(file) ? [] : [key];
    });

    // Assert
    expect(
      weak,
      explain({
        id: "test/mutator-reason",
        what: `訳か場所のない受け入れがある（${weak.join("、")}）`,
        why: "訳のない受け入れは、テストの穴をふさいだのか、見逃したのかが分からない",
        instead: "reason に同じ動きになる訳を、where にファイル:行を書く（例: mutator.accepted.json）",
      }),
    ).toEqual([]);
  });
});
