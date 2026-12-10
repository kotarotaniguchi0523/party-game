/**
 * 要件（docs/requirements.md）と画面（docs/screens.md）が、テストにつながっているか。まだつながっていないものは
 * 鍵（test/locks）に並べ、鍵は減らすだけにする。
 */
import { describe, expect, it } from "vite-plus/test";
import { added, readLock, removed } from "./locks.ts";
import { explain } from "./rule.ts";
import { screensWithoutVrt, untestedRequirements } from "./sources.ts";

describe("要件とテスト", () => {
  const lock = readLock("untested-requirements.json") as string[];
  const current = untestedRequirements();

  it("テストが番号を挙げていない要件は、鍵より増えない", () => {
    // Act
    const grown = added(current, lock);

    // Assert
    expect(
      grown,
      explain({
        id: "req/traceability",
        what: `どのテストも挙げていない要件が増えた（${grown.join("、")}）`,
        why: "要件を確かめるテストがないと、壊れても誰も気付かない",
        instead:
          "その要件を確かめるテストの名前か説明に番号（F1、例外12 など）を書く（例: test/model/room.model.test.ts）",
      }),
    ).toEqual([]);
  });

  it("テストができた要件は、鍵から消す", () => {
    // Act
    const covered = removed(current, lock);

    // Assert
    expect(
      covered,
      explain({
        id: "req/traceability",
        what: `テストができたのに、鍵に残っている要件がある（${covered.join("、")}）`,
        why: "鍵に残すと、あとでそのテストが消えても気付けない",
        instead: "鍵から消す（例: test/locks/untested-requirements.json）",
      }),
    ).toEqual([]);
  });
});

describe("画面と見た目の比較", () => {
  const lock = readLock("screens-without-vrt.json") as string[];
  const current = screensWithoutVrt();

  it("見た目の比較（e2e/vrt）がない画面は、鍵より増えない", () => {
    // Act
    const grown = added(current, lock);

    // Assert
    expect(
      grown,
      explain({
        id: "screens/vrt",
        what: `見た目の比較がない画面が増えた（${grown.join("、")}）`,
        why: "比べる絵がないと、見た目が崩れても誰も気付かない",
        instead: "e2e/vrt に、画面の名前を含むテストを足して絵を撮る（例: e2e/vrt/screens.spec.ts）",
      }),
    ).toEqual([]);
  });

  it("見た目の比較ができた画面は、鍵から消す", () => {
    // Act
    const covered = removed(current, lock);

    // Assert
    expect(
      covered,
      explain({
        id: "screens/vrt",
        what: `見た目の比較ができたのに、鍵に残っている画面がある（${covered.join("、")}）`,
        why: "鍵に残すと、あとでその比較が消えても気付けない",
        instead: "鍵から消す（例: test/locks/screens-without-vrt.json）",
      }),
    ).toEqual([]);
  });
});
