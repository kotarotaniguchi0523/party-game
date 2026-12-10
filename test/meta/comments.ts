/**
 * TypeScript と TSX のコメントを取り出す（コメントの量と言い回しを数えるため）。文字列、テンプレート、正規表現の中の // や /* は
 * コメントにしない。JSX の文の中のアポストロフィなど、読み違えうるところは数えるための近似で、型の検査には使わない。
 */

/** 1つのコメント。`line` は始まりの行（1から）、`text` は // や /* を含めた全体。 */
export type Comment = { line: number; text: string };

/** これの後ろの / は割り算でなく正規表現の始まり（記号）。 */
const BEFORE_REGEX = new Set([
  "",
  "(",
  ",",
  "=",
  ":",
  "[",
  "!",
  "&",
  "|",
  "?",
  "{",
  "}",
  ";",
  "+",
  "-",
  "*",
  "%",
  "<",
  ">",
  "~",
  "^",
]);
/** これの後ろの / は正規表現の始まり（語）。 */
const WORDS_BEFORE_REGEX = new Set([
  "return",
  "typeof",
  "case",
  "do",
  "else",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "throw",
]);

/** 読み進める位置と、正規表現かを見分けるための直前の記号と語、テンプレートの ${ の中の { の深さ。 */
type Cursor = { at: number; previous: string; word: string; braces: number[] };

const isWord = (char: string | undefined): boolean => char !== undefined && /[\w$]/u.test(char);

/** 引用符（' か "）の文字列の終わりの次。 */
function quotedEnd(source: string, start: number, quote: string): number {
  let at = start + 1;
  while (at < source.length && source[at] !== quote && source[at] !== "\n") at += source[at] === "\\" ? 2 : 1;
  return at + 1;
}

/** テンプレートの文の終わりの次と、${ で止まったか。 */
function templateEnd(source: string, start: number): { end: number; open: boolean } {
  let at = start;
  while (at < source.length) {
    if (source[at] === "\\") at += 2;
    else if (source[at] === "`") return { end: at + 1, open: false };
    else if (source.startsWith("${", at)) return { end: at + 2, open: true };
    else at += 1;
  }
  return { end: at, open: false };
}

/** 正規表現（フラグまで）の終わりの次。 */
function regexEnd(source: string, start: number): number {
  let at = start + 1;
  let inClass = false;
  while (at < source.length && source[at] !== "\n" && (inClass || source[at] !== "/")) {
    if (source[at] === "\\") at += 1;
    else if (source[at] === "[") inClass = true;
    else if (source[at] === "]") inClass = false;
    at += 1;
  }
  at += 1;
  while (at < source.length && /[a-z]/u.test(source.charAt(at))) at += 1;
  return at;
}

/** `cursor.at` から始まる1つ（コメント、文字列、記号）の終わりの次。コメントなら `found` に足す。 */
function step(source: string, cursor: Cursor, found: { start: number; end: number }[]): number {
  const { at } = cursor;
  const char = source.charAt(at);
  const pair = source.slice(at, at + 2);
  if (pair === "//") {
    const end = source.indexOf("\n", at);
    found.push({ start: at, end: end === -1 ? source.length : end });
    return end === -1 ? source.length : end;
  }
  if (pair === "/*") {
    const close = source.indexOf("*/", at + 2);
    const end = close === -1 ? source.length : close + 2;
    found.push({ start: at, end });
    return end;
  }
  if (char === "'" || char === '"') {
    cursor.previous = "a";
    return quotedEnd(source, at, char);
  }
  const depth = cursor.braces.at(-1);
  if (char === "`" || (char === "}" && depth === 0)) {
    if (char === "}") cursor.braces.pop();
    const { end, open } = templateEnd(source, at + 1);
    if (open) cursor.braces.push(0);
    cursor.previous = "a";
    return end;
  }
  if (char === "/" && (BEFORE_REGEX.has(cursor.previous) || WORDS_BEFORE_REGEX.has(cursor.word))) {
    cursor.previous = "a";
    return regexEnd(source, at);
  }
  if (depth !== undefined && (char === "{" || char === "}")) {
    cursor.braces.splice(-1, 1, depth + (char === "{" ? 1 : -1));
  }
  if (isWord(char)) {
    cursor.word = (isWord(source[at - 1]) ? cursor.word : "") + char;
    cursor.previous = "a";
  } else if (!/\s/u.test(char)) {
    cursor.word = "";
    cursor.previous = char;
  }
  return at + 1;
}

/** `source` のコメントを、出てくる順に返す。 */
export function commentsOf(source: string): Comment[] {
  const found: { start: number; end: number }[] = [];
  const cursor: Cursor = { at: 0, previous: "", word: "", braces: [] };
  while (cursor.at < source.length) cursor.at = step(source, cursor, found);
  return found.map(({ start, end }) => ({
    line: source.slice(0, start).split("\n").length,
    text: source.slice(start, end),
  }));
}
