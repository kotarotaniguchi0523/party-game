// 端末の知らせ（client error）のスタックを、ビルドの前のファイルと行に戻す:
//   node scripts/resolve-stack.ts <source map のディレクトリ> < stack.txt
// source map は CI の build ジョブが成果物（client-sourcemaps-<コミット>）に上げたもの（SOURCEMAP=1 のビルド。本番には置かない）。
// 知らせの `build` と同じコミットのものを使う。スタックの `/assets/<名前>.js:<行>:<列>` を、同じ名前の `.js.map` で引き、
// 行の終わりに `→ <元のファイル>:<行>:<列>（<名前>）` を足して出す。map のないファイルの行は、そのまま出す。
import { existsSync, readFileSync } from "node:fs";
import { SourceMap } from "node:module";
import path from "node:path";

const dir = process.argv.at(2);
if (!dir) {
  console.error("使い方: node scripts/resolve-stack.ts <source map のディレクトリ> < stack.txt");
  process.exit(2);
}

const maps = new Map<string, SourceMap | null>();
/** `file`（ハッシュ付きの JS の名前）の source map。ないときは null。 */
function mapOf(file: string): SourceMap | null {
  if (!maps.has(file)) {
    const where = path.join(dir!, `${file}.map`);
    maps.set(file, existsSync(where) ? new SourceMap(JSON.parse(readFileSync(where, "utf8")) as never) : null);
  }
  return maps.get(file)!;
}

/** スタックの 1 行に出てくる場所（`/assets/<名前>.js:<行>:<列>`）。行と列は 1 から数える。 */
const FRAME = /\/assets\/(?<file>[^/\s():?#]+\.js)(?:\?[^\s():]*)?:(?<line>\d+):(?<column>\d+)/u;

function resolveLine(line: string): string {
  const frame = FRAME.exec(line)?.groups;
  if (!frame) return line;
  const origin = mapOf(frame.file!)?.findOrigin(Number(frame.line), Number(frame.column));
  if (!origin || !("fileName" in origin)) return line;
  const name = origin.name ? `（${origin.name}）` : "";
  // map の中のパスは出力のディレクトリからの相対（../../src/...）なので、リポジトリからのパスにする
  const file = origin.fileName.replace(/^(?:\.\.\/)+/u, "");
  return `${line}  → ${file}:${origin.lineNumber}:${origin.columnNumber}${name}`;
}

const stack = readFileSync(0, "utf8");
process.stdout.write(
  stack
    .split("\n")
    .map((line) => resolveLine(line))
    .join("\n"),
);
