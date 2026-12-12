/**
 * 検査の文そのものを守る。文は lint/say.ts の形（[ID] 何が違反か。なぜ: …。代わりに: …）で、「例:」が指す手本はいまある。
 */
import { describe, expect, it } from "vite-plus/test";
import { lint } from "../../lint/config.ts";
import { messagesIn, snapshot } from "../../lint/lock.ts";
import { exists, readText, repoFiles } from "../../scripts/repo-files.ts";
import { explain } from "./rule.ts";

const SHAPE = /^\[[a-z]+\/[a-z0-9-]+\] [^\n]+。なぜ: [^\n]+。代わりに: [^\n]+$/u;

/** 検査の文を書くファイル（lint の規則と設定、フック、CI のスクリプト、決まりのテスト）。 */
const SOURCES = repoFiles().filter(
  (file) =>
    /^lint\/[^/]+\.ts$/u.test(file) ||
    ["scripts/agent-guard.ts", "scripts/check-lint-guard.ts", "test/repo-rules.test.ts"].includes(file) ||
    /^test\/meta\/[^/]+\.ts$/u.test(file),
);
const read = readText;

describe("meta/message-shape", () => {
  it("lint の設定の文は、どれも say の形", () => {
    // Act
    const messages = messagesIn(snapshot(lint));
    const bad = messages.filter((each) => !SHAPE.test(each.text)).map((each) => `${each.where}: ${each.text}`);

    // Assert
    expect(
      messages.length,
      explain({
        id: "meta/message-shape",
        what: "lint の設定から文が1つも見つからない",
        why: "見つからなければ、文の形を確かめていないのと同じ",
        instead: "lint/lock.ts の messagesIn が設定の形に合っているかを直す",
      }),
    ).toBeGreaterThan(0);
    expect(
      bad,
      explain({
        id: "meta/message-shape",
        what: "lint の設定に say の形でない文がある",
        why: "エージェントは文書を読まず、この文だけを読んで直す",
        instead: "lint/say.ts の say(ID, 何が違反か, なぜ, 代わりに) で書く（例: lint/messages.ts の NO_MOCK）",
      }),
    ).toEqual([]);
  });

  it("自分で書く lint の規則は、どの報告も say で文を作る", () => {
    // Act
    const bare = [...read("lint/party.ts").matchAll(/\bmessage:\s*(?!\s|say\(|string\b)/gu)].map(
      (match) => `lint/party.ts:${read("lint/party.ts").slice(0, match.index).split("\n").length}`,
    );

    // Assert
    expect(
      bare,
      explain({
        id: "meta/message-shape",
        what: "lint/party.ts に say を通さない文がある",
        why: "エージェントは文書を読まず、この文だけを読んで直す",
        instead: "message: say(ID, 何が違反か, なぜ, 代わりに) と書く",
      }),
    ).toEqual([]);
  });

  it("検査の ID は「領域/名前」の形", () => {
    // Act
    const ids = SOURCES.flatMap((file) =>
      [...read(file).matchAll(/(?:say\(\s*|\bid:\s*)"(?<id>[^"]*)"/gu)].map(
        (match) => `${file}: ${match.groups?.id ?? ""}`,
      ),
    );
    const bad = ids.filter((line) => !/: [a-z]+\/[a-z0-9-]+$/u.test(line));

    // Assert
    expect(
      ids.length,
      explain({
        id: "meta/message-shape",
        what: "検査の ID が1つも見つからない",
        why: "見つからなければ、ID の形を確かめていないのと同じ",
        instead: "このテストの SOURCES と、ID を拾う正規表現を直す",
      }),
    ).toBeGreaterThan(0);
    expect(
      bad,
      explain({
        id: "meta/message-shape",
        what: "形の崩れた検査の ID がある",
        why: "ID で文と検査を結ぶ。崩れると探せない",
        instead: "「ui/react-aria」のように、小文字の領域と名前を / でつなぐ",
      }),
    ).toEqual([]);
  });

  it("決まりのテストは、落ちたときの文を say の形で出す（expect に explain の文を渡す）", () => {
    // Arrange
    const rules = SOURCES.filter((file) => file.endsWith(".test.ts") && file !== "test/meta/agent-guard.test.ts");

    // Act
    const bare = rules.flatMap((file) =>
      [...read(file).matchAll(/(?<![\w.])expect\((?![^;]*?,\s*explain\()/gu)].map(
        (match) => `${file}:${read(file).slice(0, match.index).split("\n").length}`,
      ),
    );

    // Assert
    expect(
      bare,
      explain({
        id: "meta/message-shape",
        what: "決まりのテストが explain の文なしで expect を使っている",
        why: "落ちたときに expected false to be true としか出ず、何を直すかがわからない",
        instead: "expect の2つめの引数に test/meta/rule.ts の explain(ID、何が違反か、なぜ、代わりに) を渡す",
      }),
    ).toEqual([]);
  });
});

/** 文の「例:」が指す手本（ファイルと、「の」のあとの名前。atoms.名前 は src/client/atoms.ts の名前）。 */
function examples(): { file: string; at: string; name?: string }[] {
  return SOURCES.flatMap((source) =>
    [...read(source).matchAll(/例: (?<target>[\w./-]+)(?: の (?<name>[A-Za-z_]\w*))?/gu)].map((match) => {
      const target = match.groups?.target ?? "";
      const atom = /^atoms\.(?<name>\w+)$/u.exec(target)?.groups?.name;
      return atom === undefined
        ? { file: target, at: source, name: match.groups?.name }
        : { file: "src/client/atoms.ts", at: source, name: atom };
    }),
  );
}

describe("meta/example-exists", () => {
  it("文の「例:」が指すファイルと名前は、いまのリポジトリにある", () => {
    // Arrange
    const found = examples();

    // Act
    const missing = found
      .filter(
        ({ file, name }) => !exists(file) || (name !== undefined && !new RegExp(`\\b${name}\\b`, "u").test(read(file))),
      )
      .map(({ file, at, name }) => `${at}: ${file}${name === undefined ? "" : ` の ${name}`}`);

    // Assert
    expect(
      found.length,
      explain({
        id: "meta/example-exists",
        what: "文から「例:」が1つも見つからない",
        why: "見つからなければ、手本があるかを確かめていないのと同じ",
        instead: "このテストの examples の正規表現を直す",
      }),
    ).toBeGreaterThan(0);
    expect(
      missing,
      explain({
        id: "meta/example-exists",
        what: "文の「例:」が指す手本がない",
        why: "エージェントは手本を写して直す。ない手本を指すと、別の書き方を作り出す",
        instead: "文の「例:」を、いまある手本のファイルと名前に直す",
      }),
    ).toEqual([]);
  });
});
