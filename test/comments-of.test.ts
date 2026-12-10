import { describe, expect, it } from "vite-plus/test";
import { commentsOf } from "./meta/comments.ts";

describe("コメントの取り出し", () => {
  it("// と /* */ をコメントにし、行を数える", () => {
    // Arrange
    const source = "const a = 1; // 1つめ\n/**\n * 2つめ\n */\nconst b = 2;\n/* 3つめ */";

    // Act
    const comments = commentsOf(source);

    // Assert
    expect(comments).toEqual([
      { line: 1, text: "// 1つめ" },
      { line: 2, text: "/**\n * 2つめ\n */" },
      { line: 6, text: "/* 3つめ */" },
    ]);
  });

  it("文字列、テンプレート、正規表現の中の // と /* はコメントにしない", () => {
    // Arrange: テンプレートの埋め込みの始まり（ドルと波かっこ）
    const open = ["$", "{"].join("");
    const source = [
      'const url = "https://example.com"; // 本物',
      `const path = \`/a/${open}b /* 中 */ }//c\`;`,
      String.raw`const re = /\/\/[/*]/u.test(x);`,
      "const half = total / 2; // 割り算のあと",
    ].join("\n");

    // Act
    const comments = commentsOf(source).map((comment) => comment.text);

    // Assert
    expect(comments).toEqual(["// 本物", "/* 中 */", "// 割り算のあと"]);
  });
});
