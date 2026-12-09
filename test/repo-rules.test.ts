/**
 * リポジトリの決まりのうち、lint（vite.config.ts）と型では見られないものを、ファイルを読んで確かめる。
 * 前は文書に文で書いていた決まりを、ここへ移した。
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";
import cloudflareConfig from "../cloudflare.config";
import * as atoms from "../src/client/atoms";

const read = (file: string) => readFileSync(file, "utf8");

const PackageSchema = v.object({
  scripts: v.record(v.string(), v.string()),
  dependencies: v.record(v.string(), v.string()),
  devDependencies: v.record(v.string(), v.string()),
});
const pkg = v.parse(PackageSchema, JSON.parse(read("package.json")));
const allDependencies = { ...pkg.dependencies, ...pkg.devDependencies };
const ci = read(".github/workflows/ci.yml");
// 入っているパッケージの一覧（最後の packages: から後）。overrides などの行は数えない。改行は \n にそろえて読む
const lock = read("pnpm-lock.yaml").replaceAll("\r\n", "\n");
const lockPackagesStart = lock.lastIndexOf("\npackages:\n");
if (lockPackagesStart === -1) throw new Error("pnpm-lock.yaml に packages: が見つからない");
const lockPackages = lock.slice(lockPackagesStart);

/** 入れないと決めた依存と、その理由（入れるなら、先に決め直してここを変える）。 */
const NOT_USED: { name: string; reason: string }[] = [
  { name: "wrangler", reason: "Cloudflare の操作は cf（cloudflare.config.ts）で行う" },
  { name: "hono", reason: "WebSocket は routePartykitRequest、画面からの呼び出しは TanStack Start のサーバー関数" },
  { name: "hono-party", reason: "hono と同じ" },
  { name: "@pixi/react", reason: "PixiJS は src/client/effects で命令的に動かす" },
  { name: "@pixi/sound", reason: "効果音は Web Audio でその場で作る" },
  {
    name: "jotai-eager",
    reason: "サーバーから届くものはすべて同期の値。非同期の atom は遊び方のアニメの部品だけで、Suspense で読む",
  },
  { name: "@xstate/react", reason: "XState はサーバーのルームの中だけで動かす" },
];

/** Worker の名前。ほかの Worker（同じアカウントのもの）には触らない。 */
const WORKERS = ["party-game", "party-game-staging"];

/**
 * Worker に付けてよいバインディングの種類。R2 は無料枠でも支払いの登録が要り、データセットはビルドで埋め込むので KV も読まない。
 * Analytics Engine は無料プランで使える（1 日 10 万件まで書け、超えた分は捨てられて課金されない）。
 */
const BINDING_KINDS = new Set([
  "text",
  "version-metadata",
  "rate-limit",
  "assets",
  "durable-object",
  "analytics-engine-dataset",
]);

const ExportSchema = v.looseObject({ type: v.string(), storage: v.optional(v.string()) });
const BindingSchema = v.looseObject({ type: v.string() });
const WorkerSchema = v.object({
  worker: v.object({
    name: v.string(),
    exports: v.record(v.string(), ExportSchema),
    env: v.record(v.string(), BindingSchema),
  }),
});
const workerOf = (mode: string) =>
  v.parse(WorkerSchema, (cloudflareConfig as unknown as (ctx: { mode: string }) => unknown)({ mode }));

/** 読む文書（外から写した要件定義書と、棚卸しの記録は除く）。 */
const DOCS = ["AGENTS.md", "README.md", ...listFiles("docs").filter((file) => file.endsWith(".md"))].filter(
  (file) => existsSync(file) && !["docs/requirements.md", "docs/agent-text-audit.md"].includes(file),
);

/** 使わないと文書に書くために名前を出してよいファイル（あってはいけない）。 */
const ABSENT_FILES = ["wrangler.jsonc", "wrangler.json", "wrangler.toml"];

/** リポジトリのファイル（依存と生成物を除く）。 */
function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const skip = new Set(["node_modules", ".git", ".cloudflare", ".claude", ".agents", ".tanstack", ".mutator"]);
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !skip.has(entry.name))
    .flatMap((entry) => {
      const file = dir === "." ? entry.name : `${dir}/${entry.name}`;
      return entry.isDirectory() ? listFiles(file) : [file];
    });
}

describe("依存", () => {
  it.for(NOT_USED)("$name は入れない（$reason）", ({ name }) => {
    // Act
    const found = Object.keys(allDependencies).includes(name);

    // Assert
    expect(found).toBe(false);
  });

  it.for(["xstate", "@xstate/test"])("ベータの %s は版を固定する（^ や ~ を付けない）", (name) => {
    // Act
    const range = allDependencies[name];

    // Assert
    expect(range).toMatch(/^\d+\.\d+\.\d+(?:-[\w.]+)?$/u);
  });

  it("pnpm の minimumReleaseAge を既定（1日）より短くしない", () => {
    // Act
    const setting = /^minimumReleaseAge:\s*(?<minutes>\d+)/mu.exec(read("pnpm-workspace.yaml"))?.groups?.minutes;

    // Assert
    expect(setting === undefined || Number(setting) >= 1440).toBe(true);
  });

  it.for([
    "minimumReleaseAgeStrict: true",
    "minimumReleaseAgeIgnoreMissingTime: false",
    "trustPolicy: no-downgrade",
    "blockExoticSubdeps: true",
    "strictDepBuilds: true",
    "trustLockfile: false",
  ])("pnpm の供給網の守りを外さない: %s", (line) => {
    // Act
    const lines = read("pnpm-workspace.yaml").split("\n");

    // Assert
    expect(lines).toContain(line);
  });

  it("minimumReleaseAgeExclude で待ちを外すのは、版を1つに決めたものだけ（パッケージごと外さない）", () => {
    // Arrange
    const block = /^minimumReleaseAgeExclude:\n(?<items>(?:\s+-.*\n?)*)/mu.exec(read("pnpm-workspace.yaml"));
    const items = (block?.groups?.items ?? "")
      .split("\n")
      .map((line) =>
        line
          .replace(/^\s*-\s*/u, "")
          .replaceAll('"', "")
          .trim(),
      )
      .filter((item) => item !== "");

    // Act
    const unpinned = items.filter((item) => !/^@?[^@\s]+@\d+\.\d+\.\d+(?:-[\w.]+)?$/u.test(item));

    // Assert
    expect(unpinned).toEqual([]);
  });

  // Vite プラグインはこの4つの版を、vitest プラグインは miniflare の版を決め打ちで持ち、cf は ^ で同じ版に寄る。
  // 道具を1つだけ上げると版が分かれ、ビルドとテストとデプロイで結果がずれるので、cf と2つのプラグインはそろえて上げる
  it.for(["@cloudflare/config", "@cloudflare/build-output-utils", "@cloudflare/runtime-types", "miniflare"])(
    "%s はロックファイルに1つの版しかない",
    (name) => {
      // Arrange
      const entry = new RegExp(`^ {2}'?${name}@(?<version>[^:(']+)`, "gmu");

      // Act
      const versions = new Set([...lockPackages.matchAll(entry)].map((match) => match.groups?.version));

      // Assert
      expect([...versions]).toHaveLength(1);
    },
  );
});

describe("Cloudflare", () => {
  it.for(["production", "staging"])(
    "%s の Worker は名前が決まっていて、無料プランの SQLite の Durable Object だけを使う",
    (mode) => {
      // Act
      const { worker } = workerOf(mode);

      // Assert
      expect(WORKERS).toContain(worker.name);
      expect(Object.values(worker.exports).map((each) => each.storage)).toEqual(["sqlite"]);
      expect(Object.values(worker.env).filter((binding) => !BINDING_KINDS.has(binding.type))).toEqual([]);
    },
  );

  it("package.json のスクリプトが指す Worker は、このリポジトリの Worker だけ", () => {
    // Act
    const named = Object.values(pkg.scripts).flatMap((script) =>
      [...script.matchAll(/--worker\s+(?<name>\S+)/gu)].map((match) => match.groups?.name),
    );

    // Assert
    expect(named.filter((name) => name === undefined || !WORKERS.includes(name))).toEqual([]);
  });

  it("wrangler を使わない（設定ファイルもスクリプトも CI も）", () => {
    // Act
    const files = ABSENT_FILES.filter((file) => existsSync(file));
    const scripts = Object.values(pkg.scripts).filter((script) => /\bwrangler\b/u.test(script));

    // Assert
    expect(files).toEqual([]);
    expect(scripts).toEqual([]);
    expect(ci).not.toMatch(/\bwrangler\b/u);
  });

  it("CI は Cloudflare へ何も送らない（deploy は --dry-run だけ、秘密の値を読まない）", () => {
    // Act
    const deploys = ci.split("\n").filter((line) => /\bcf deploy\b/u.test(line));

    // Assert
    expect(deploys.length).toBeGreaterThan(0);
    expect(deploys.filter((line) => !line.includes("--dry-run"))).toEqual([]);
    expect(ci).not.toMatch(/\bsecrets\./u);
  });
});

describe("道具の版", () => {
  const mise = read("mise.toml");
  const config = read("vite.config.ts");

  it("jactionlint は mise.toml と CI のイメージで同じ版（rhysd/actionlint は使わない）", () => {
    // Act
    const local = /^jactionlint\s*=\s*"(?<version>[^"]+)"/mu.exec(mise)?.groups?.version;
    const image = /ghcr\.io\/jdx\/jactionlint:(?<version>[^@\s]+)/u.exec(ci)?.groups?.version;

    // Assert
    expect(local).toBeDefined();
    expect(image).toBe(local);
    expect([ci, mise, config].join("\n")).not.toMatch(/rhysd\/actionlint/u);
  });

  it("CI の Playwright のイメージは @playwright/test と同じ版", () => {
    // Act
    const images = [...ci.matchAll(/mcr\.microsoft\.com\/playwright:v(?<version>[\d.]+)-/gu)].map(
      (match) => match.groups?.version,
    );

    // Assert
    expect(images.length).toBeGreaterThan(0);
    expect(new Set(images)).toEqual(new Set([allDependencies["@playwright/test"]]));
  });
});

describe("src の決まり", () => {
  const sources = listFiles("src").filter((file) => /\.tsx?$/u.test(file) && !file.endsWith(".gen.ts"));

  it("atoms を値として読むときは `import * as atoms` で読む（型だけは名前で読んでよい）", () => {
    // Act
    const imports = [...sources, ...listFiles("test")].flatMap((file) =>
      [...read(file).matchAll(/^import (?!type )(?<what>.+?) from "[^"]*\/(?:[a-z]+-)*atoms";/gmu)].map(
        (match) => `${file}: ${match.groups?.what}`,
      ),
    );

    // Assert
    expect(imports.filter((line) => !line.endsWith(": * as atoms"))).toEqual([]);
    expect(imports.length).toBeGreaterThan(0);
  });

  it("atom の名前に Atom を付けない（atoms.xxx と書く）", () => {
    // Act
    const names = Object.keys(atoms).filter((name) => name.endsWith("Atom"));

    // Assert
    expect(names).toEqual([]);
  });

  it("サーバー関数は POST にする（既定の GET は中身を URL に載せる）", () => {
    // Act
    const calls = sources.flatMap((file) =>
      [...read(file).matchAll(/createServerFn\((?<options>[^)]*)\)/gu)].map((match) => match.groups?.options),
    );

    // Assert
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.filter((arg) => !/method:\s*"POST"/u.test(arg ?? ""))).toEqual([]);
  });
});

describe("テストの書き方", () => {
  const tests = listFiles("test").filter((file) => /^test\/(?:worker\/)?[^/]+\.test\.ts$/u.test(file));

  it.for(tests)("%s のどのテストも // Act と // Assert で分ける（AAA）", (file) => {
    // Arrange
    const text = read(file);
    const starts = [...text.matchAll(/^\s*it(?:\.for|\.each)?[<(]/gmu)].map((match) => match.index);

    // Act
    const missing = starts
      .map((start, index) => ({ start, body: text.slice(start, starts[index + 1] ?? text.length) }))
      .filter(({ body }) => !body.includes("// Act") || !body.includes("// Assert"))
      .map(({ start }) => text.slice(0, start).split("\n").length);

    // Assert
    expect(missing).toEqual([]);
  });

  it("オラクルは本物のコード（src）を上で型だけ読み込み、値は駆動の中で import() する（読み込みの失敗も断るため）", () => {
    // Arrange
    const oracles = listFiles("test/oracles").filter((file) => file.endsWith(".oracle.test.ts"));

    // Act
    const statics = oracles.flatMap((file) =>
      [...read(file).matchAll(/^import (?!type )[^;]+? from "(?<from>\.\.\/\.\.\/src\/[^"]+)";/gmu)].map(
        (match) => `${file}: ${match.groups?.from}`,
      ),
    );

    // Assert
    expect(oracles.length).toBeGreaterThan(0);
    expect(statics).toEqual([]);
  });
});

describe("文書", () => {
  const files = listFiles(".");
  const basenames = new Set(files.map((file) => path.basename(file)));
  const directory = /^(?:src|test|e2e|scripts|docs|public|assets-src|\.github)\//u;
  const codeFile = /\.(?:ts|tsx|mjs|json|jsonc|pkl|toml|ya?ml)$/u;

  it.for(DOCS)("%s が名前を出すファイルはある", (doc) => {
    // Act
    const missing = [...read(doc).matchAll(/`(?<span>[^`\n]+)`/gu)]
      .map((match) => match.groups?.span ?? "")
      .filter((span) => !/[\s*{}<>…]/u.test(span) && !ABSENT_FILES.includes(span))
      .filter((span) =>
        directory.test(span) ? !existsSync(span) : codeFile.test(span) && !span.includes("/") && !basenames.has(span),
      );

    // Assert
    expect(missing).toEqual([]);
  });

  it.for(DOCS)("%s が書く `vp run` と `pnpm` のスクリプトは package.json にある", (doc) => {
    // Act
    const missing = [
      ...read(doc).matchAll(/\b(?:vp run|pnpm(?: run)?)(?: --[\w-]+)* (?<name>[a-z][\w-]*(?::[\w-]+)*)/gu),
    ]
      .map((match) => match.groups?.name ?? "")
      .filter((name) => !["install", "exec", "add", "approve", "dlx"].includes(name) && !(name in pkg.scripts));

    // Assert
    expect(missing).toEqual([]);
  });
});
