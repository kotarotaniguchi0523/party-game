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
import { explain } from "./meta/rule.ts";

const read = (file: string) => readFileSync(file, "utf8");

const PackageSchema = v.object({
  scripts: v.record(v.string(), v.string()),
  dependencies: v.record(v.string(), v.string()),
  devDependencies: v.record(v.string(), v.string()),
});
const pkg = v.parse(PackageSchema, JSON.parse(read("package.json")));
const allDependencies = { ...pkg.dependencies, ...pkg.devDependencies };

const VersionsSchema = v.optional(v.record(v.string(), v.string()), {});
const InstalledSchema = v.object({
  version: v.string(),
  dependencies: VersionsSchema,
  peerDependencies: VersionsSchema,
});
/** 入っているパッケージの package.json。 */
const installed = (name: string) => v.parse(InstalledSchema, JSON.parse(read(`node_modules/${name}/package.json`)));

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
const WORKERS = new Set(["party-game", "party-game-staging"]);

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

/** 読む文書（外から写した要件定義書は除く）。 */
const DOCS = ["AGENTS.md", "README.md", ...listFiles("docs").filter((file) => file.endsWith(".md"))].filter(
  (file) => existsSync(file) && file !== "docs/requirements.md",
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
  it.for(NOT_USED)("$name は入れない（$reason）", ({ name, reason }) => {
    // Act
    const found = Object.keys(allDependencies).filter((each) => each === name);

    // Assert
    expect(
      found,
      explain({
        id: "deps/not-used",
        what: `${name} を package.json に入れた`,
        why: `使わないと決めた（${reason}）`,
        instead: "いまの依存で作る。どうしても要るなら、先に人に決め直してもらい、このテストの NOT_USED を変える",
      }),
    ).toEqual([]);
  });

  it.for(["xstate", "@xstate/test"])("ベータの %s は版を固定する（^ や ~ を付けない）", (name) => {
    // Act
    const range = allDependencies[name] ?? "";

    // Assert
    expect(
      /^\d+\.\d+\.\d+(?:-[\w.]+)?$/u.test(range),
      explain({
        id: "deps/pinned-beta",
        what: `${name} の版が「${range}」で、1つに決まっていない`,
        why: "ベータは版ごとに書き方が変わり、^ や ~ だと黙って上がる",
        instead: "package.json で版を 6.0.0-beta.8 のように1つに書く",
      }),
    ).toBe(true);
  });

  it("pnpm の minimumReleaseAge を既定（1日）より短くしない", () => {
    // Act
    const setting = /^minimumReleaseAge:\s*(?<minutes>\d+)/mu.exec(read("pnpm-workspace.yaml"))?.groups?.minutes;

    // Assert
    expect(
      setting === undefined || Number(setting) >= 1440,
      explain({
        id: "deps/release-age",
        what: `pnpm-workspace.yaml の minimumReleaseAge が ${setting ?? "なし"} 分`,
        why: "公開から1日以内の版は乗っ取られていることがある",
        instead: "1440 以上に戻す。待ちが明けていない版が要るなら人に確かめる",
      }),
    ).toBe(true);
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
    expect(
      lines,
      explain({
        id: "deps/supply-chain",
        what: `pnpm-workspace.yaml に「${line}」がない`,
        why: "pnpm の供給網の守り（公開直後の版、信頼の格下げ、依存のビルド）が外れる",
        instead: `pnpm-workspace.yaml に「${line}」を戻す。外す訳があるなら人に確かめる`,
      }),
    ).toContain(line);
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
    expect(
      unpinned,
      explain({
        id: "deps/release-age-exclude",
        what: "pnpm-workspace.yaml の minimumReleaseAgeExclude に、版を決めずにパッケージごと外したものがある",
        why: "パッケージごと外すと、そのあと公開される版も待たずに入る",
        instead: "名前@版 の形で1つの版だけを外す（例: pnpm-workspace.yaml）。外す訳は人に確かめる",
      }),
    ).toEqual([]);
  });

  it("minimumReleaseAgeExclude の上に、認めた日と待ちが明ける日時の注記がある", () => {
    // Arrange
    const text = read("pnpm-workspace.yaml");
    const at = text.search(/^minimumReleaseAgeExclude:/mu);
    const note = /(?:^#.*\n)+$/mu.exec(text.slice(0, Math.max(at, 0)))?.[0] ?? "";

    // Act
    const noted = /認め.*\d{4}-\d{2}-\d{2}/u.test(note) && /明け.*\d{4}-\d{2}-\d{2} \d{1,2}:\d{2}/u.test(note);

    // Assert
    expect(
      at === -1 || noted,
      explain({
        id: "deps/release-age-exclude",
        what: "pnpm-workspace.yaml の minimumReleaseAgeExclude の上に、認めた日か待ちが明ける日時の注記がない",
        why: "いつ認めたか、いつ消してよいかが分からないと、明けたあとも除外が残る",
        instead:
          "除外の上の注記に「認めた: 2026-12-09（名前）」と「明ける: 2026-12-10 9:00（日本時間）」を書き、明けたら除外ごと消す（例: pnpm-workspace.yaml）",
      }),
    ).toBe(true);
  });

  // Vite プラグインはこの4つの版を、vitest プラグインは miniflare の版を決め打ちで持ち、cf は ^ で同じ版に寄る。
  // 道具を1つだけ上げると版が分かれ、ビルドとテストとデプロイで結果がずれるので、cf と2つのプラグインはそろえて上げる
  it.for(["@cloudflare/config", "@cloudflare/build-output-utils", "@cloudflare/runtime-types", "miniflare"])(
    "%s はロックファイルに1つの版しかない",
    (name) => {
      // Arrange
      const entry = new RegExp(`^ {2}'?${name}@(?<version>[^:(']+)`, "gmu");

      // Act
      const versions = [...new Set([...lockPackages.matchAll(entry)].map((match) => match.groups?.version))];

      // Assert
      expect(
        versions,
        explain({
          id: "tools/cloudflare-versions",
          what: `${name} がロックファイルに ${versions.length} 個の版である（${versions.join("、")}）`,
          why: "版が分かれると、ビルドとテストとデプロイで結果がずれる",
          instead: "cf、@cloudflare/vite-plugin、@cloudflare/vitest-plugin をそろえて上げる",
        }),
      ).toHaveLength(1);
    },
  );
});

describe("Cloudflare", () => {
  it.for(["production", "staging"])(
    "%s の Worker は名前が決まっていて、無料プランの SQLite の Durable Object だけを使う",
    (mode) => {
      // Act
      const { worker } = workerOf(mode);
      const storages = Object.values(worker.exports)
        .map((each) => each.storage)
        .filter((storage) => storage !== "sqlite");
      const bindings = Object.values(worker.env)
        .map((binding) => binding.type)
        .filter((type) => !BINDING_KINDS.has(type));

      // Assert
      expect(
        WORKERS.has(worker.name),
        explain({
          id: "ops/other-resources",
          what: `cloudflare.config.ts の Worker の名前が ${worker.name}`,
          why: "同じアカウントにほかの Worker（fit-redesign）があり、触らない",
          instead: "party-game と party-game-staging だけを使う",
        }),
      ).toBe(true);
      expect(
        Object.keys(worker.exports),
        explain({
          id: "ops/free-plan",
          what: `cloudflare.config.ts の Durable Object が ${Object.keys(worker.exports).length} 個`,
          why: "ルームの Durable Object は1つにしてある",
          instead: "ルームの Durable Object を使い回す。増やすなら人に確かめる",
        }),
      ).toHaveLength(1);
      expect(
        [...storages, ...bindings],
        explain({
          id: "ops/free-plan",
          what: "cloudflare.config.ts に無料プランで使えないか、決めていない保存先やバインディングがある",
          why: "Workers Paid が要るか、R2 のように支払いの登録が要る",
          instead: "無料の範囲（SQLite の Durable Object と BINDING_KINDS）で作る。要るなら人に確かめる",
        }),
      ).toEqual([]);
    },
  );

  it("package.json のスクリプトが指す Worker は、このリポジトリの Worker だけ", () => {
    // Act
    const named = Object.values(pkg.scripts).flatMap((script) =>
      [...script.matchAll(/--worker\s+(?<name>\S+)/gu)].map((match) => match.groups?.name),
    );

    // Assert
    expect(
      named.filter((name) => name === undefined || !WORKERS.has(name)),
      explain({
        id: "ops/other-resources",
        what: "package.json のスクリプトがほかの Worker を指している",
        why: "同じアカウントにある別の Worker（fit-redesign）は、読むこともしない",
        instead: "party-game と party-game-staging だけを使う",
      }),
    ).toEqual([]);
  });

  it("wrangler を使わない（設定ファイルもスクリプトも CI も）", () => {
    // Act
    const files = ABSENT_FILES.filter((file) => existsSync(file));
    const scripts = Object.values(pkg.scripts).filter((script) => /\bwrangler\b/u.test(script));
    const inCi = /\bwrangler\b/u.test(ci) ? [".github/workflows/ci.yml"] : [];

    // Assert
    expect(
      [...files, ...scripts, ...inCi],
      explain({
        id: "ops/no-wrangler",
        what: "wrangler を使った",
        why: "Cloudflare の操作は cf CLI と cloudflare.config.ts にそろえた",
        instead: "cf の同じ操作を使う",
      }),
    ).toEqual([]);
  });

  it("CI は Cloudflare へ何も送らない（deploy は --dry-run だけ、秘密の値を読まない）", () => {
    // Act
    const deploys = ci.split("\n").filter((line) => /\bcf deploy\b/u.test(line));
    const sending = [
      ...deploys.filter((line) => !line.includes("--dry-run")),
      ...(/\bsecrets\./u.test(ci) ? ["secrets."] : []),
    ];

    // Assert
    expect(
      deploys.length,
      explain({
        id: "ops/no-prod-deploy",
        what: "CI にデプロイの予行（cf deploy --dry-run）がない",
        why: "予行がないと、デプロイで落ちることにマージのあとで気づく",
        instead: ".github/workflows/ci.yml の build に cf deploy --prebuilt --dry-run を戻す",
      }),
    ).toBeGreaterThan(0);
    expect(
      sending,
      explain({
        id: "ops/no-prod-deploy",
        what: "CI が Cloudflare へ送るか、秘密の値を読む",
        why: "本番へは main へのマージで動く Workers Builds でだけ出す",
        instead: "CI の cf deploy には --dry-run を付け、secrets を読まない",
      }),
    ).toEqual([]);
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
    expect(
      local !== undefined && image === local,
      explain({
        id: "tools/versions",
        what: `jactionlint の版が mise.toml（${local ?? "なし"}）と CI のイメージ（${image ?? "なし"}）で違う`,
        why: "手元と CI で検査の結果がずれる",
        instead: "mise.toml と .github/workflows/ci.yml のイメージの版をそろえる",
      }),
    ).toBe(true);
    expect(
      !/rhysd\/actionlint/u.test([ci, mise, config].join("\n")),
      explain({
        id: "tools/versions",
        what: "rhysd/actionlint を使った",
        why: "actionlint は jdx が引き継いだ jactionlint にそろえた",
        instead: "ghcr.io/jdx/jactionlint を使う",
      }),
    ).toBe(true);
  });

  it.for(["vite", "vitest"])("%s は vite-plus が使う版と同じ（package.json と overrides）", (name) => {
    // Arrange
    const wanted = installed("vite-plus").dependencies[name];
    const override = new RegExp(`^  ${name}: "(?<version>[^"]+)"$`, "mu").exec(read("pnpm-workspace.yaml"));

    // Act
    const versions = [allDependencies[name], override?.groups?.version];

    // Assert
    expect(
      versions,
      explain({
        id: "tools/versions",
        what: `${name} の版（package.json、overrides）が ${versions.join("、")} で、vite-plus の ${wanted ?? "なし"} と違う`,
        why: "overrides が全体をその版に置き換えるので、vite-plus が確かめていない組み合わせでビルドとテストが動く",
        instead: "package.json と pnpm-workspace.yaml の版を、入っている vite-plus の dependencies に合わせる",
      }),
    ).toEqual([wanted, wanted]);
  });

  // pnpm は peer の食い違いを警告で済ませるので、片方だけが上がって自動でマージされないように、ここで落とす
  it("oxc-transform-react は @vitejs/plugin-react の peer の範囲の版", () => {
    // Arrange
    const range = installed("@vitejs/plugin-react").peerDependencies["oxc-transform-react"] ?? "なし";
    const { version } = installed("oxc-transform-react");

    // Act
    const bounds = /^>=0\.(?<from>\d+)\.0 <0\.(?<below>\d+)\.0$/u.exec(range)?.groups;
    const minor = Number(/^0\.(?<minor>\d+)\./u.exec(version)?.groups?.minor);

    // Assert
    expect(
      bounds,
      explain({
        id: "tools/versions",
        what: `@vitejs/plugin-react の oxc-transform-react の peer（${range}）を読み取れない`,
        why: "読み取れなければ、範囲に入っているかを確かめていないのと同じ",
        instead: "このテストの正規表現を、範囲の書き方に合わせて直す",
      }),
    ).toBeDefined();
    expect(
      minor >= Number(bounds?.from) && minor < Number(bounds?.below),
      explain({
        id: "tools/versions",
        what: `oxc-transform-react ${version} が @vitejs/plugin-react の peer（${range}）に入っていない`,
        why: "範囲の外の版は、React Compiler の変換を @vitejs/plugin-react が確かめていない",
        instead: "package.json の oxc-transform-react を、入っている @vitejs/plugin-react の peer の範囲の版にする",
      }),
    ).toBe(true);
  });

  it("CI の Playwright のイメージは @playwright/test と同じ版", () => {
    // Act
    const images = [...ci.matchAll(/mcr\.microsoft\.com\/playwright:v(?<version>[\d.]+)-/gu)].map(
      (match) => match.groups?.version,
    );
    const wanted = allDependencies["@playwright/test"];

    // Assert
    expect(
      images.length,
      explain({
        id: "tools/versions",
        what: "CI に Playwright のイメージがない",
        why: "e2e と見た目の比較は公式のイメージの中で流す",
        instead: ".github/workflows/ci.yml の e2e と vrt に mcr.microsoft.com/playwright のイメージを戻す",
      }),
    ).toBeGreaterThan(0);
    expect(
      images.filter((version) => version !== wanted),
      explain({
        id: "tools/versions",
        what: `CI の Playwright のイメージの版が @playwright/test（${wanted ?? "なし"}）と違う`,
        why: "ブラウザの版がずれると、見た目の基準の画像と合わない",
        instead: "package.json の @playwright/test と、.github/workflows/ci.yml のイメージの版をそろえる",
      }),
    ).toEqual([]);
  });
});

describe("src の決まり", () => {
  const sources = listFiles("src").filter((file) => /\.tsx?$/u.test(file) && !file.endsWith(".gen.ts"));

  it("atoms を値として読むときは `import * as atoms` で読む（型だけは名前で読んでよい）", () => {
    // Act
    const imports = [...sources, ...listFiles("test")].flatMap((file) =>
      [...read(file).matchAll(/^import (?!type )(?<what>.+?) from "[^"]*\/(?:[a-z]+-)*atoms";/gmu)].map(
        (match) => `${file}: ${match.groups?.what ?? ""}`,
      ),
    );

    // Assert
    expect(
      imports.length,
      explain({
        id: "state/atom-imports",
        what: "atoms を読み込むファイルが1つも見つからない",
        why: "見つからなければ、読み込み方を確かめていないのと同じ",
        instead: "このテストの正規表現を、atoms のファイルの名前に合わせて直す",
      }),
    ).toBeGreaterThan(0);
    expect(
      imports.filter((line) => !line.endsWith(": * as atoms")),
      explain({
        id: "state/atom-imports",
        what: "atoms を名前で読み込んだ",
        why: "atoms.xxx と書くと、端末の状態だと読んですぐわかる",
        instead: "import * as atoms from で読む（例: atoms.connection）",
      }),
    ).toEqual([]);
  });

  it("atom の名前に Atom を付けない（atoms.xxx と書く）", () => {
    // Act
    const names = Object.keys(atoms).filter((name) => name.endsWith("Atom"));

    // Assert
    expect(
      names,
      explain({
        id: "state/atom-names",
        what: "atom の名前の後ろに Atom を付けた",
        why: "atoms.xxx と読むので、Atom は2回書くことになる",
        instead: "Atom を外した名前にする（例: atoms.connection）",
      }),
    ).toEqual([]);
  });

  it("サーバー関数は POST にする（既定の GET は中身を URL に載せる）", () => {
    // Act
    const calls = sources.flatMap((file) =>
      [...read(file).matchAll(/createServerFn\((?<options>[^)]*)\)/gu)].map(
        (match) => `${file}: ${match.groups?.options ?? ""}`,
      ),
    );

    // Assert
    expect(
      calls.length,
      explain({
        id: "server/post-only",
        what: "createServerFn が1つも見つからない",
        why: "見つからなければ、POST かを確かめていないのと同じ",
        instead: "このテストの正規表現を、サーバー関数の書き方に合わせて直す",
      }),
    ).toBeGreaterThan(0);
    expect(
      calls.filter((call) => !/method:\s*"POST"/u.test(call)),
      explain({
        id: "server/post-only",
        what: "POST でないサーバー関数がある",
        why: "既定の GET は中身を URL に載せ、ログやキャッシュに残る",
        instead: 'createServerFn({ method: "POST" }) と書く（例: src/server/rooms.functions.ts の createRoom）',
      }),
    ).toEqual([]);
  });
});

describe("テストの書き方", () => {
  const tests = listFiles("test").filter((file) => /^test\/(?:worker\/|meta\/)?[^/]+\.test\.ts$/u.test(file));

  it.for(tests)("%s のどのテストも // Act と // Assert で分ける（AAA）", (file) => {
    // Arrange
    const text = read(file);
    const starts = [...text.matchAll(/^\s*it(?:\.for|\.each)?[<(]/gmu)].map((match) => match.index);

    // Act
    const missing = starts
      .map((start, index) => ({ start, body: text.slice(start, starts[index + 1] ?? text.length) }))
      .filter(({ body }) => !body.includes("// Act") || !body.includes("// Assert"))
      .map(({ start }) => `${file}:${text.slice(0, start).split("\n").length}`);

    // Assert
    expect(
      missing,
      explain({
        id: "test/aaa",
        what: "// Act と // Assert で分けていないテストがある",
        why: "何をして何を確かめるかが、読んですぐわかるようにする",
        instead: "テストの中を // Arrange、// Act、// Assert の3つに分ける（例: test/room-core.test.ts）",
      }),
    ).toEqual([]);
  });

  it("オラクルは本物のコード（src）を上で型だけ読み込み、値は駆動の中で import() する（読み込みの失敗も断るため）", () => {
    // Arrange
    const oracles = listFiles("test/oracles").filter((file) => file.endsWith(".oracle.test.ts"));

    // Act
    const statics = oracles.flatMap((file) =>
      [...read(file).matchAll(/^import (?!type )[^;]+? from "(?<from>\.\.\/\.\.\/src\/[^"]+)";/gmu)].map(
        (match) => `${file}: ${match.groups?.from ?? ""}`,
      ),
    );

    // Assert
    expect(
      oracles.length,
      explain({
        id: "test/oracle-imports",
        what: "オラクルのテストが1つも見つからない",
        why: "見つからなければ、読み込み方を確かめていないのと同じ",
        instead: "このテストの道のり（test/oracles の *.oracle.test.ts）を直す",
      }),
    ).toBeGreaterThan(0);
    expect(
      statics,
      explain({
        id: "test/oracle-imports",
        what: "オラクルが本物のコードを値として上で読み込んでいる",
        why: "読み込みで落ちる壊し方を、オラクルが断れない",
        instead:
          "上では import type だけにし、値は駆動の中で await import() する（例: test/oracles/coin-layout.oracle.test.ts）",
      }),
    ).toEqual([]);
  });
});

describe("文書", () => {
  const files = listFiles(".");
  const basenames = new Set(files.map((file) => path.basename(file)));
  const directory = /^(?:src|test|e2e|scripts|docs|public|assets-src|\.github|lint)\//u;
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
    expect(
      missing,
      explain({
        id: "docs/dead-refs",
        what: `${doc} がないファイルの名前を出している`,
        why: "ない場所を指す文書は、読んだエージェントを迷わせる",
        instead: "文書の名前をいまのファイルに直すか、その行を消す",
      }),
    ).toEqual([]);
  });

  it.for(DOCS)("%s が書く `vp run` と `pnpm` のスクリプトは package.json にある", (doc) => {
    // Act
    const missing = [
      ...read(doc).matchAll(/\b(?:vp run|pnpm(?: run)?)(?: --[\w-]+)* (?<name>[a-z][\w-]*(?::[\w-]+)*)/gu),
    ]
      .map((match) => match.groups?.name ?? "")
      .filter((name) => !["install", "exec", "add", "approve", "dlx"].includes(name) && !(name in pkg.scripts));

    // Assert
    expect(
      missing,
      explain({
        id: "docs/dead-refs",
        what: `${doc} が package.json にないスクリプトを書いている`,
        why: "ないスクリプトを流そうとして、作業が止まる",
        instead: "文書のスクリプトの名前を package.json に合わせるか、その行を消す",
      }),
    ).toEqual([]);
  });
});
