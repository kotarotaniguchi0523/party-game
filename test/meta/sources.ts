/**
 * 決まりのテスト（test/meta）が読む、リポジトリの中身の取り出し方。鍵のファイル（test/locks）を作り直すときも同じものを使う
 * （node scripts/print-locks.ts）。
 */
import { ATOM_FILES } from "../../lint/messages.ts";
import { exists, readText, repoFiles } from "../../scripts/repo-files.ts";
import { commentsOf } from "./comments.ts";

/** atom を作ってよいファイル（lint/messages.ts）。 */
export const atomFiles = (): string[] => [...ATOM_FILES].toSorted();

/** オラクルの法則（id と、法則の文の1つめ）。 */
export function oracleLaws(): Record<string, string> {
  const laws: Record<string, string> = {};
  for (const file of repoFiles().filter((each) => /^test\/oracles\/.*\.oracle\.test\.ts$/u.test(each))) {
    for (const match of readText(file).matchAll(
      /\bid: "(?<id>[^"]+)",\s*law: (?:law\(\s*|\{\s*statement:\s*)"(?<law>(?:[^"\\]|\\.)*)"/gu,
    )) {
      laws[match.groups!.id!] = match.groups!.law!;
    }
  }
  return laws;
}

/** モデルのテスト（test/model）の名前。 */
export function modelTests(): string[] {
  return repoFiles()
    .filter((file) => /^test\/model\/.*\.test\.ts$/u.test(file))
    .flatMap((file) =>
      [...readText(file).matchAll(/^\s*(?:it|describe)\(\s*"(?<name>[^"]+)"/gmu)].map(
        (match) => `${file}: ${match.groups!.name!}`,
      ),
    )
    .toSorted();
}

/** oracleProperty の呼び出しのうち、guarded で包んでいないもの（ファイル:行）。 */
export function unguardedOracles(): string[] {
  return repoFiles()
    .filter((file) => /^test\/oracles\/.*\.oracle\.test\.ts$/u.test(file))
    .flatMap((file) => {
      const text = readText(file);
      return [...text.matchAll(/\boracleProperty\((?!\s*guarded\()/gu)].map(
        (match) => `${file}:${text.slice(0, match.index).split("\n").length}`,
      );
    });
}

/** package.json の gaps の --source に並ぶファイル。 */
export function gapsSources(): string[] {
  const pkg = JSON.parse(readText("package.json")) as { scripts: Record<string, string> };
  return (/--source\s+(?<list>\S+)/u.exec(pkg.scripts.gaps ?? "")?.groups?.list ?? "").split(",").filter(Boolean);
}

/** 抜けの検査（gaps）が見るべき本番のファイル（ルームの層と、置き方の計算）。 */
export function gapsTargets(): string[] {
  return repoFiles()
    .filter(
      (file) =>
        /^src\/server\/room\/(?:domain|workflow|usecase|service)\/[^/]+\.ts$/u.test(file) ||
        /^src\/client\/[^/]+-layout\.ts$/u.test(file),
    )
    .toSorted();
}

/** 依存の名前（dependencies と devDependencies）。 */
export function dependencyNames(): string[] {
  const pkg = JSON.parse(readText("package.json")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).toSorted();
}

/** 要件の番号（機能要件の F1〜と、例外と対処の 1〜）。 */
function requirementIds(): string[] {
  const lines = readText("docs/requirements.md").split("\n");
  const section = (title: string) => {
    const start = lines.findIndex((line) => new RegExp(`^#{2,3} ${title}`, "u").test(line));
    const end = lines.findIndex((line, index) => index > start && line.startsWith("#"));
    return start === -1 ? [] : lines.slice(start + 1, end === -1 ? undefined : end);
  };
  const features = section("機能要件").flatMap((line) => /^\| (?<id>F\d+) /u.exec(line)?.groups?.id ?? []);
  const exceptions = section("例外と対処").flatMap((line) => {
    const id = /^\| (?<id>\d+) \|/u.exec(line)?.groups?.id;
    return id === undefined ? [] : [`例外${id}`];
  });
  return [...features, ...exceptions];
}

/** テスト（test と e2e）の中で番号を挙げていない要件。 */
export function untestedRequirements(): string[] {
  const text = repoFiles()
    .filter((file) => /^(?:test|e2e)\/.*\.ts$/u.test(file) && !file.startsWith("test/meta/"))
    .map((file) => readText(file))
    .join("\n");
  return requirementIds().filter((id) => {
    const pattern = id.startsWith("F")
      ? new RegExp(`(?<![A-Za-z0-9])${id}(?![0-9])`, "u")
      : new RegExp(`例外 ?${id.slice(2)}(?![0-9])`, "u");
    return !pattern.test(text);
  });
}

/** screens.md の画面（「画面の一覧」より後ろの ## の見出し。「（絵なし）」は落とす）。 */
function screens(): string[] {
  const text = readText("docs/screens.md");
  const after = text.slice(text.indexOf("## 画面の一覧"));
  return [...after.matchAll(/^## (?<name>.+)$/gmu)]
    .map((match) => match.groups!.name!.replace(/（絵なし）$/u, "").trim())
    .filter((name) => name !== "画面の一覧");
}

/** 見た目の比較（e2e/vrt）のテストの名前。 */
function vrtTests(): string[] {
  return repoFiles()
    .filter((file) => /^e2e\/vrt\/.*\.spec\.ts$/u.test(file))
    .flatMap((file) =>
      [...readText(file).matchAll(/\btest\(\s*[`"](?<name>[^`"]+)[`"]/gu)].map((match) => match.groups!.name!),
    );
}

/** 画面の見出しと、見た目の比較のテストの名前が違うもの（screens.md の名前 → テストの名前に含まれる語）。 */
const SCREEN_ALIASES: Record<string, string> = { 結果発表: "ラウンド結果" };

/** 見た目の比較がない画面。 */
export function screensWithoutVrt(): string[] {
  const tests = vrtTests();
  return screens().filter((screen) => !tests.some((name) => name.includes(SCREEN_ALIASES[screen] ?? screen)));
}

/** 色の値（#rrggbb、rgb()、hsl()）の数を、ファイルごとに数える。CSS の :root の中は数えない。PixiJS の 0x の色は数えない。 */
export function colorLiterals(): Record<string, number> {
  const COLOR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(/giu;
  const counts: Record<string, number> = {};
  for (const file of repoFiles().filter((each) => /^src\/.*\.(?:css|tsx?)$/u.test(each))) {
    const code = readText(file).replaceAll(/\/\*[\s\S]*?\*\//gu, "");
    const text = file.endsWith(".css")
      ? code.replaceAll(/:root\s*\{[^}]*\}/gu, "")
      : code.replaceAll(/^\s*\/\/[^\n]*/gmu, "");
    const count = [...text.matchAll(COLOR)].length;
    if (count > 0) counts[file] = count;
  }
  return counts;
}

/**
 * 形（valibot の XxxSchema）があるのに、型 Xxx を { … } で手で書いているもの（ファイル: 型の名前）。型は v.InferOutput で形から作る。
 */
export function handWrittenSchemaTypes(): string[] {
  return repoFiles()
    .filter((file) => /^src\/.*\.tsx?$/u.test(file))
    .flatMap((file) => {
      const text = readText(file);
      const schemas = new Set(
        [...text.matchAll(/\bconst (?<name>[A-Z]\w*)Schema\b/gu)].map((match) => match.groups!.name!),
      );
      return [...text.matchAll(/^export type (?<name>[A-Z]\w*)(?:<[^>]*>)? = (?<body>[^;]*)/gmu)]
        .filter(({ groups }) => schemas.has(groups!.name!) && groups!.body!.startsWith("{"))
        .map(({ groups }) => `${file}: ${groups!.name!}`);
    })
    .toSorted();
}

/** guarded で包んだオラクルの数。 */
export function guardedCount(): number {
  return repoFiles()
    .filter((file) => /^test\/oracles\/.*\.oracle\.test\.ts$/u.test(file))
    .reduce((sum, file) => sum + [...readText(file).matchAll(/\bguarded\(\{/gu)].length, 0);
}

/** コメントを数える本番のファイル（src の TypeScript。生成した経路の表は除く）。 */
function sourceFiles(): string[] {
  return repoFiles()
    .filter((file) => /^src\/.*\.tsx?$/u.test(file) && file !== "src/routeTree.gen.ts")
    .toSorted();
}

/** src のコメントの合計（UTF-8 のバイト）。 */
export function commentBytes(): number {
  return sourceFiles()
    .flatMap((file) => commentsOf(readText(file)))
    .reduce((sum, comment) => sum + new TextEncoder().encode(comment.text).length, 0);
}

/** 決まりの言い回し（書く人への指図）。説明のコメントの「〜しない」（コードがしないこと）とは分けるため、指図にしか出ない形だけ。 */
const RULE_WORDS = /てはいけない|禁止|ここにだけ|にだけ置|だけに置/u;

/** 決まりの言い回しを含むコメントの数（ファイルごと）。 */
export function ruleComments(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const file of sourceFiles()) {
    const count = commentsOf(readText(file)).filter((comment) => RULE_WORDS.test(comment.text)).length;
    if (count > 0) counts[file] = count;
  }
  return counts;
}

/** 消した文書の名前と、消した文書の節（設計の 6.3 など）。外から写した要件定義書は、写した元の言い方のまま残すので除く。 */
const DEAD_REFS = /設計の ?\d+\.\d+|デザインドック|design-doc\.md|agent-text-audit/u;

/** 消した文書を指すところ（ファイル:行）。 */
export function deadRefs(): string[] {
  return repoFiles()
    .filter(
      (file) =>
        /\.(?:ts|tsx|mjs|md|json|ya?ml)$/u.test(file) &&
        file !== "docs/requirements.md" &&
        !file.startsWith("test/meta/") &&
        !file.startsWith("test/locks/"),
    )
    .flatMap((file) =>
      readText(file)
        .split("\n")
        .flatMap((text, index) => (DEAD_REFS.test(text) ? [`${file}:${index + 1}`] : [])),
    );
}

/** AGENTS.md の箇条書きの行。 */
export function agentsLines(): string[] {
  return readText("AGENTS.md")
    .split("\n")
    .filter((line) => line.startsWith("- "));
}

/** AGENTS.md の大きさ（UTF-8 のバイト）。 */
export function agentsBytes(): number {
  return new TextEncoder().encode(readText("AGENTS.md")).length;
}

/** `from` の相手（相対の指定）を、リポジトリの中のファイルにする（拡張子と index を補う）。 */
function resolveImport(from: string, specifier: string): string | undefined {
  const parts = from.split("/").slice(0, -1);
  for (const part of specifier.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== ".") parts.push(part);
  }
  const base = parts.join("/");
  return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find(
    (file) => /\.tsx?$/u.test(file) && exists(file),
  );
}

/**
 * `entry` を読み込むと、ついでに読み込まれる（実行される）このリポジトリのファイル。型だけの読み込み（import type、export type）と、
 * あとで読む import() は数えない。`stopAt` のファイルの先はたどらない。
 */
export function loadedModules(entry: string, stopAt: readonly string[] = []): string[] {
  const seen = new Set<string>([entry]);
  const queue = [entry];
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    const imports = stopAt.includes(file)
      ? []
      : readText(file).matchAll(/^(?:import|export)\s+(?!type\b)[^;]*?["'](?<specifier>\.{1,2}\/[^"']+)["']/gmu);
    for (const found of imports) {
      const target = resolveImport(file, found.groups!.specifier!);
      if (target !== undefined && !seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
    }
  }
  return [...seen].toSorted();
}
