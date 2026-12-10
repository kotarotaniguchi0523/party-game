/**
 * 状態（atom）の置き場の決まり。atom を作ってよいファイルは lint/messages.ts の ATOM_FILES で、ここで鍵と比べて増やさせない。
 */
import { describe, expect, it } from "vite-plus/test";
import { added, readLock } from "./locks.ts";
import { atomFiles } from "./sources.ts";
import { explain } from "./rule.ts";

describe("atom の置き場", () => {
  it("atom を作ってよいファイルは、鍵（test/locks/atom-files.json）より増えない", () => {
    // Act
    const grown = added(atomFiles(), readLock("atom-files.json") as string[]);

    // Assert
    expect(
      grown,
      explain({
        id: "state/atom-files-fixed",
        what: `atom を作ってよいファイルが増えた（${grown.join("、")}）`,
        why: "状態の置き場が散ると、どこに何があるか探せず、同じものを2か所に持ってずれる",
        instead: "いまの4つのどれかに足す（例: src/client/atoms.ts）。増やすなら人に頼んで鍵を変えてもらう",
      }),
    ).toEqual([]);
  });
});
