/**
 * エージェント（Claude Code）のフック（.claude/settings.json）。人の端末の編集やコマンドには関わらない（Claude Code だけが流す）。
 *   node scripts/agent-guard.ts pre   … 道具を使う前。止めるなら文を標準エラーに書き、終了コード 2 で止める
 *   node scripts/agent-guard.ts post  … 編集のあと。編集したファイルに lint をかけ、落ちたら文を返す
 * 入力（標準入力の JSON）が読めないときは何もしない（止めない）。
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { disables } from "../lint/approvals.ts";
import { directivesIn } from "../lint/directives.ts";
import { say } from "../lint/say.ts";

/** フックに渡る道具の呼び出し（Claude Code の hooks の入力のうち使うところ）。 */
export type HookInput = {
  session_id?: string;
  cwd?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
};

/** 止める訳（say の形の文）。止めなければ undefined。 */
type Verdict = string | undefined;

const APPROVALS = "lint/approvals.ts";
const LOCK = "lint/config-lock.json";
/** 書き換える操作（読むだけのコマンドは止めない）。リダイレクト（>）は redirects で、書く先を見て決める。 */
const WRITES =
  /(?:\btee\b|\bsed\s+-i|\bperl\s+-[a-z]*i|\bmv\b|\bcp\b|\brm\b|\btruncate\b|\bpython3?\b|\bnode\s+-e|\bgit\s+(?:checkout|restore|apply)\b)/u;

/** リダイレクトで書く先（`2>&1` のような向け直しと /dev/null は書かないので除く）。 */
function redirects(command: string): string[] {
  return [...command.matchAll(/>(?!>|&)\s*(?<target>[^\s;&|)]+)/gu)]
    .map((match) => match.groups?.target ?? "")
    .filter((target) => target !== "/dev/null");
}

/** `file` を書き換えるコマンドか（file を省くと、どこかのファイルを書き換えるか）。 */
function writes(command: string, file?: string): boolean {
  if (file !== undefined && !command.includes(file)) return false;
  const targets = redirects(command);
  return (
    WRITES.test(command) || (file === undefined ? targets.length > 0 : targets.some((each) => each.includes(file)))
  );
}

/** 引用符で囲んだ所を1つの語（_）にする（コミットの文などに書いた字を、コマンドの引数と取り違えない）。 */
const unquote = (command: string) => command.replaceAll(/"(?:[^"\\]|\\.)*"|'[^']*'/gu, "_");

/** コマンドを `;`、`&`、`|`、改行、括弧、バッククォートで区切り、語に分ける（語の引用符は外す）。 */
function segments(command: string): string[][] {
  return command
    .split(/[;&|\n()`]/u)
    .map((segment) =>
      segment
        .trim()
        .split(/\s+/u)
        .map((word) => word.replaceAll(/["']/gu, ""))
        .filter(Boolean),
    )
    .filter((words) => words.length > 0);
}

const RUNNERS = new Set(["pnpm", "npm", "yarn", "vp", "bun"]);

/** パッケージのスクリプトとして流す名前（`pnpm -s run deploy:staging` の `deploy:staging`）。 */
function scriptsRun(command: string): string[] {
  return segments(command).flatMap((words) => {
    const at = words.findIndex((word) => RUNNERS.has(word));
    if (at === -1) return [];
    const rest = words.slice(at + 1).filter((word) => word !== "run" && word !== "run-script");
    const first = rest.findIndex((word) => !word.startsWith("-"));
    if (first === -1) return [];
    const [name = "", ...after] = rest.slice(first);
    // `--filter app deploy` のように、値をとる旗の後ろの語は値かもしれないので、次の語も見る
    const next = first > 0 ? after.find((word) => !word.startsWith("-")) : undefined;
    return next === undefined ? [name] : [name, next];
  });
}

/** lint-lock（鍵を作り直すスクリプト）を流すか。読むだけ（cat scripts/lint-lock.ts など）は流さない。 */
function runsLintLock(command: string): boolean {
  if (scriptsRun(command).includes("lint-lock")) return true;
  return segments(command).some((words) => {
    const head = words.find((word) => !/^\w+=/u.test(word)) ?? "";
    const runs = words.some((word) => ["node", "tsx", "bun", "deno"].includes(word)) || head.endsWith("lint-lock.ts");
    return runs && words.some((word) => word.endsWith("lint-lock.ts"));
  });
}

/** 値をとる `git commit` の長い旗（次の語はその値）。 */
const COMMIT_VALUE_FLAGS = new Set([
  "--message",
  "--file",
  "--reuse-message",
  "--reedit-message",
  "--author",
  "--date",
  "--template",
  "--cleanup",
  "--fixup",
  "--squash",
  "--trailer",
]);

/** 短い旗のまとまり（`-am` など）を、値をとる旗（-m、-F、-C、-c、-t）の前の旗と、そこで値が終わるかに分ける。 */
function shortFlags(word: string | undefined): { flags: string; needsValue: boolean } | undefined {
  const groups = /^-(?<flags>[^mFCct]*)(?<value>[mFCct])?(?<rest>.*)$/u.exec(word ?? "")?.groups;
  if (groups === undefined || !/^-[A-Za-z]+$/u.test(word ?? "")) return undefined;
  return { flags: groups.flags ?? "", needsValue: groups.value !== undefined && groups.rest === "" };
}

/** 値をとる git 自身の旗（次の語はその値）。 */
const GIT_VALUE_FLAGS = new Set(["-c", "-C", "--git-dir", "--work-tree", "--namespace", "--exec-path", "--config-env"]);

/** `git commit` の旗に -n（--no-verify の短い形）があるか。-m などの値（引用符の中も）は旗として読まない。 */
function commitSkipsHooks(command: string): boolean {
  return segments(unquote(command)).some((words) => {
    const git = words.findIndex((word) => (word.split("/").at(-1) ?? word) === "git");
    if (git === -1) return false;
    // git の旗（-c x=y、-C 道のり などは値を1つとる）を読み飛ばした最初の語が commit のときだけ
    let at = git + 1;
    while ((words[at] ?? "").startsWith("-")) at += GIT_VALUE_FLAGS.has(words[at] ?? "") ? 2 : 1;
    if (words[at] !== "commit") return false;
    const args = words.slice(at + 1);
    return args.some((word, index) => {
      const before = args[index - 1];
      const isValue = COMMIT_VALUE_FLAGS.has(before ?? "") || shortFlags(before)?.needsValue === true;
      return !isValue && shortFlags(word)?.flags.includes("n") === true;
    });
  });
}

const NO_PROD = say(
  "ops/no-prod-deploy",
  "手元から本番へ出そうとした",
  "本番へは main へのマージで動く Workers Builds でだけ出す",
  "PR を出す。検証環境は人に頼まれたときだけ pnpm deploy:staging",
);
const STAGING = say(
  "ops/staging-on-request",
  "検証環境へ出そうとした",
  "検証環境へは人に頼まれたときだけ出す",
  "頼まれていなければ出さない。頼まれていたら、人に流してもらう",
);

/** cf の読むだけのコマンドと、手元だけのコマンド。 */
function cfAllowed(args: string): boolean {
  const words = args.trim().split(/\s+/u);
  const [first = "", second = ""] = words;
  if (words.includes("--help") || words.includes("-h")) return true;
  if (["build", "dev", "whoami", "help", "version", "--version", "preview"].includes(first)) return true;
  if (first === "workers" && second === "types") return true;
  if (first === "observability" && second === "tail") return true;
  if (first === "deploy") return words.includes("--dry-run");
  return words.slice(1, 3).some((word) => ["list", "ls", "get", "info", "show", "status", "tail"].includes(word));
}

/** 前に付けても、後ろのコマンドをそのまま流すもの（`env FOO=1 cf …`、`time cf …`、`bash -c "cf …"`）。 */
const WRAPPERS = new Set(["env", "time", "sudo", "nice", "nohup", "command", "builtin", "xargs", "bash", "sh", "zsh"]);
/** パッケージの道具を流すもの（`pnpm exec cf …`、`npx cf …`、`pnpm cf …`）。後ろの exec、dlx、x も読み飛ばす。 */
const TOOL_RUNNERS = new Set([...RUNNERS, "npx", "bunx", "pnpx"]);
const TOOL_RUN_WORDS = new Set(["exec", "dlx", "x", "--"]);
/** 値を1つとる、道具を流すものの旗（`pnpm --filter app exec cf …` の app は値）。 */
const RUNNER_VALUE_FLAGS = new Set(["--filter", "-F", "-C", "--dir", "--workspace", "-w", "--prefix", "-u", "--user"]);

/** 区切りの中で、じっさいに流れるコマンドの名前と引数（前に付く環境変数、包むコマンド、道具を流すもの、旗を読み飛ばす）。 */
function commandOf(words: readonly string[]): { name: string; args: string[] } | undefined {
  let at = 0;
  let wrapped = false;
  while (at < words.length) {
    const word = words[at] ?? "";
    const base = word.split("/").at(-1) ?? word;
    if (/^\w+=/u.test(word) || (wrapped && (word.startsWith("-") || TOOL_RUN_WORDS.has(word)))) {
      at += wrapped && RUNNER_VALUE_FLAGS.has(word) ? 2 : 1;
    } else if (WRAPPERS.has(base) || TOOL_RUNNERS.has(base)) {
      wrapped = true;
      at += 1;
    } else {
      return { name: base, args: words.slice(at + 1) };
    }
  }
  return undefined;
}

/** 名前が `tool`（`./node_modules/.bin/cf` のような道のりも）のコマンドの引数を、区切りごとに並べる。 */
function toolCommands(command: string, tool: string): string[] {
  return segments(command).flatMap((words) => {
    const found = commandOf(words);
    return found?.name === tool ? [found.args.join(" ")] : [];
  });
}

/** cf のコマンドの引数（`pnpm exec cf deploy …` の `deploy …`）。 */
function cfCommands(command: string): string[] {
  return toolCommands(command, "cf");
}

function checkCf(command: string): Verdict {
  for (const args of cfCommands(command)) {
    if (/^\s*secret\b/u.test(args)) {
      return say(
        "ops/secrets-on-request",
        "機密値を変えようとした",
        "人に頼まれたときだけ変える",
        "頼まれていなければ止める",
      );
    }
    if (/^\s*kv\b/u.test(args) && /\bdelete\b/u.test(args)) {
      return say(
        "ops/kv-delete-on-request",
        "KV のデータを消そうとした",
        "データセットを空にするとビルドが止まる。消すのは人に頼まれたときだけ",
        "頼まれていなければ止める",
      );
    }
    if (/^\s*deploy\b/u.test(args) && !args.includes("--dry-run")) {
      return /--mode[\s=]+staging/u.test(args) ? STAGING : NO_PROD;
    }
    if (!cfAllowed(args)) {
      return say(
        "ops/config-as-code",
        `cf ${args.trim()} は Cloudflare の中身を直接変える`,
        "設定がリポジトリ（cloudflare.config.ts）と食い違う",
        "cloudflare.config.ts を変えて PR に出す。読むだけなら list、get、info、tail を使う",
      );
    }
  }
  return undefined;
}

/** --no-verify と、Git が受ける略し方（--no-ver から。--no-verbose は除く）。 */
const NO_VERIFY = /--no-ver(?:i(?:fy?)?)?(?![\w-])/u;

/**
 * curl で中身を送る書き方。-X/--request の POST、PUT、PATCH、DELETE と、-d/--data*、--json、-F/--form*、-T/--upload-file
 * （短い旗は -sd のようにまとめても、-d'{}' のように値を続けても読む）。
 */
const CURL_SENDS =
  /(?:^|\s)(?:-[A-Za-z]*X\s*|--request[\s=]*)["']?(?:POST|PUT|PATCH|DELETE)|(?:^|\s)(?:-[A-Za-z]*[dFT]|--data\S*|--json|--form\S*|--upload-file)/u;

function checkHooks(command: string): Verdict {
  const skip = NO_VERIFY.test(command) || /\bcore\.hooksPath\b/u.test(command) || commitSkipsHooks(command);
  return skip
    ? say(
        "ops/no-skip-hooks",
        "Git のフックを飛ばそうとした（--no-verify、commit -n、core.hooksPath）",
        "飛ばした検査は CI でも落ちる",
        "落ちた検査の文を読んで直す",
      )
    : undefined;
}

function checkGuardedFiles(command: string): Verdict {
  if (runsLintLock(command) || writes(command, LOCK)) {
    return say(
      "meta/lint-config-lock",
      `${LOCK} を書き換えようとした`,
      "鍵は lint の設定の承認された形で、作り直すのは人だけ",
      "lint の設定を直す。緩めるなら lint/approvals.ts の config に頼む行（approvedBy と approvedAt は null）を足す",
    );
  }
  if (/approved(?:By|At)/u.test(command) && writes(command, APPROVALS)) {
    return say(
      "meta/approval-by-agent",
      `${APPROVALS} の承認をコマンドで書き換えようとした`,
      "承認は人のもの",
      "頼む行は approvedBy と approvedAt を null にして、ファイルを編集して足す",
    );
  }
  if (/(?:oxlint|eslint)-disable/u.test(command) && writes(command)) {
    return say(
      "meta/no-disable",
      "コマンドで lint を外す行を書こうとした",
      "外す行は人が承認する",
      "コードを直す。どうしても外すなら lint/approvals.ts に頼む行を足してから、ファイルを編集して外す行を書く",
    );
  }
  return undefined;
}

export function checkBash(command: string): Verdict {
  if (/fit-redesign/u.test(command)) {
    return say(
      "ops/other-resources",
      "fit-redesign はこのリポジトリのものではない",
      "同じアカウントにある別の Worker と KV で、読むこともしない",
      "party-game と party-game-staging だけを使う",
    );
  }
  if (toolCommands(command, "wrangler").length > 0) {
    return say("ops/no-wrangler", "wrangler を使った", "Cloudflare の操作は cf CLI にそろえた", "cf の同じ操作を使う");
  }
  const scripts = scriptsRun(command);
  if (scripts.includes("deploy")) return NO_PROD;
  if (scripts.includes("deploy:staging")) return STAGING;
  if (/api\.cloudflare\.com/u.test(command) && CURL_SENDS.test(command)) {
    return say(
      "ops/config-as-code",
      "Cloudflare の API へ書き込もうとした",
      "設定がリポジトリ（cloudflare.config.ts）と食い違う",
      "cloudflare.config.ts を変えて PR に出す",
    );
  }
  return checkCf(command) ?? checkHooks(command) ?? checkGuardedFiles(command);
}

/** 編集のあとのファイルの中身（Edit と MultiEdit は、いまの中身に置き換えを当てる）。 */
export function editedText(tool: string, input: Record<string, unknown>, before: string): string | undefined {
  if (tool === "Write") return typeof input.content === "string" ? input.content : undefined;
  const edits =
    tool === "MultiEdit" && Array.isArray(input.edits)
      ? (input.edits as Record<string, unknown>[])
      : tool === "Edit"
        ? [input]
        : [];
  if (edits.length === 0) return undefined;
  let text = before;
  for (const edit of edits) {
    const from = typeof edit.old_string === "string" ? edit.old_string : "";
    const to = typeof edit.new_string === "string" ? edit.new_string : "";
    text = edit.replace_all === true ? text.replaceAll(from, () => to) : text.replace(from, () => to);
  }
  return text;
}

/** 承認を書いた値（ちょうど null でないもの。キーを引用符で囲んでも、値を式にしても拾う）。型の宣言（string | null）は除く。 */
function approvalValues(text: string): string[] {
  return [...text.matchAll(/["'`]?(?<key>approved(?:By|At))["'`]?\s*:\s*(?<value>[^,\n}]*)/gu)].flatMap((match) => {
    const value = (match.groups?.value ?? "")
      .replace(/\/\/.*$/u, "")
      .replace(/;\s*$/u, "")
      .trim();
    if (value === "null" || /^(?:string\s*\|\s*null|null\s*\|\s*string)$/u.test(value)) return [];
    return [`${match.groups?.key ?? ""}: ${value}`];
  });
}

/** 規則ごとの外す行の数。 */
function countRules(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { rule } of directivesIn(text)) counts.set(rule, (counts.get(rule) ?? 0) + 1);
  return counts;
}

export function checkEdit(file: string, before: string, after: string): Verdict {
  if (file === LOCK) {
    return say(
      "meta/lint-config-lock",
      `${LOCK} を編集しようとした`,
      "鍵は lint の設定の承認された形で、作り直すのは人だけ",
      "lint の設定を直す。緩めるなら lint/approvals.ts の config に頼む行（approvedBy と approvedAt は null）を足す",
    );
  }
  if (file === APPROVALS) {
    const left = approvalValues(before);
    const added = approvalValues(after).filter((value) => {
      const at = left.indexOf(value);
      if (at === -1) return true;
      left.splice(at, 1);
      return false;
    });
    if (added.length > 0) {
      return say(
        "meta/approval-by-agent",
        `${APPROVALS} に承認を書こうとした（${added.join("、")}）`,
        "承認は人のもの。エージェントは頼む行だけを足せる",
        "approvedBy と approvedAt を null にした行を足し、人に承認を頼む",
      );
    }
  }
  const was = countRules(before);
  const allowed = new Map<string, number>();
  for (const entry of disables.filter((each) => each.file === file)) {
    allowed.set(entry.rule, (allowed.get(entry.rule) ?? 0) + 1);
  }
  const uncovered = [...countRules(after)]
    .filter(([rule, count]) => count > (was.get(rule) ?? 0) && count > (allowed.get(rule) ?? 0))
    .map(([rule]) => rule);
  if (uncovered.length > 0) {
    return say(
      "meta/no-disable",
      `${file} で ${uncovered.join("、")} を外す行を足そうとした（lint/approvals.ts に行がない）`,
      "外した決まりはそこから誰も確かめない。lint を外すかどうかは人が決める",
      "コードを直す。どうしても外すなら、先に lint/approvals.ts の disables に file、rule、reason を書き（approvedBy と approvedAt は null）、それから外す行を書く",
    );
  }
  return undefined;
}

/** 値の中の文字（キーも含む）を、入れ子の奥まで拾う。 */
function stringsIn(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap((item: unknown) => stringsIn(item));
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => [key, ...stringsIn(item)]);
  }
  return [];
}

/** Cloudflare の MCP の道具。読むだけのものは通す。 */
export function checkCloudflareTool(tool: string, input: Record<string, unknown>): Verdict {
  // JSON.stringify では引用符が \" になり、`method: "DELETE"` を見落とす。文字の値をそのまま並べて見る
  const text = stringsIn(input).join("\n");
  if (/fit-redesign/u.test(text)) return checkBash("fit-redesign");
  const name = tool.replace(/^mcp__[^_]+(?:_[^_]+)*?__/u, "");
  const reads = ["search", "docs", "whoami", "workers_diagram"];
  const write =
    name === "execute"
      ? /method\s*:\s*["'`](?:POST|PUT|PATCH|DELETE)|\.(?:post|put|patch|delete|create|update|edit)\s*\(/iu.test(text)
      : name === "d1_studio"
        ? /\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE)\b/iu.test(text)
        : !reads.includes(name);
  return write
    ? say(
        "ops/config-as-code",
        `Cloudflare の道具（${name}）で中身を変えようとした`,
        "設定がリポジトリ（cloudflare.config.ts）と食い違う",
        "cloudflare.config.ts を変えて PR に出す。読むだけの呼び出し（GET）は通る",
      )
    : undefined;
}

/** 書く前に読む資料（古い版の書き方と混ざりやすい依存）。 */
const DOCS: { from: RegExp; read: string }[] = [
  { from: /from\s+["']xstate["']/u, read: "node_modules/xstate/docs/（XState v6 beta。v5 と書き方が違う）" },
  { from: /from\s+["']@xstate\/test["']/u, read: "node_modules/@xstate/test/README.md" },
  { from: /from\s+["']pixi\.js["']/u, read: "node_modules/pixi.js/skills/（PixiJS 8）" },
  { from: /from\s+["']@tanstack\/react-start/u, read: "node_modules/@tanstack/react-start/skills/" },
  {
    from: /from\s+["']@tanstack\/oracles/u,
    read: "node_modules/@tanstack/oracles/skills/ と docs/oracle-checklist.md",
  },
];

/** そのセッションで初めて触る依存の資料の場所（1回だけ知らせる）。 */
export function docsToRead(text: string, seen: readonly string[]): string[] {
  return DOCS.filter((doc) => doc.from.test(text) && !seen.includes(doc.read)).map((doc) => doc.read);
}

function readStdin(): HookInput | undefined {
  try {
    return JSON.parse(readFileSync(0, "utf8")) as HookInput;
  } catch {
    return undefined;
  }
}

/** リポジトリの直下からの道のり。リポジトリの外なら undefined。 */
function repoPath(file: unknown, root: string): string | undefined {
  if (typeof file !== "string") return undefined;
  const relative = path.relative(root, path.resolve(root, file)).replaceAll("\\", "/");
  return relative.startsWith("..") || path.isAbsolute(relative) ? undefined : relative;
}

function block(message: string): void {
  process.stderr.write(`${message}\n`);
  process.exitCode = 2;
}

function pre(input: HookInput, root: string): void {
  const tool = input.tool_name ?? "";
  const args = input.tool_input ?? {};
  if (tool === "Bash") {
    const verdict = checkBash(typeof args.command === "string" ? args.command : "");
    if (verdict !== undefined) block(verdict);
    return;
  }
  if (/^mcp__.*cloudflare/iu.test(tool)) {
    const verdict = checkCloudflareTool(tool, args);
    if (verdict !== undefined) block(verdict);
    return;
  }
  const file = repoPath(args.file_path, root);
  if (file === undefined) return;
  const absolute = path.join(root, file);
  const before = existsSync(absolute) ? readFileSync(absolute, "utf8") : "";
  const after = editedText(tool, args, before);
  if (after === undefined) return;
  const verdict = checkEdit(file, before, after);
  if (verdict !== undefined) {
    block(verdict);
    return;
  }
  const seenFile = path.join(tmpdir(), `party-game-docs-${(input.session_id ?? "none").replaceAll(/\W/gu, "_")}.json`);
  const seen = existsSync(seenFile) ? (JSON.parse(readFileSync(seenFile, "utf8")) as string[]) : [];
  const reads = docsToRead(after, seen);
  if (reads.length === 0) return;
  writeFileSync(seenFile, JSON.stringify([...seen, ...reads]));
  const message = say(
    "tools/read-docs",
    `${file} は古い版と書き方の違う依存を使う`,
    "学んだ書き方が古い版のものだと、型は通っても動きが違う",
    `書く前に ${reads.join("、")} を読む`,
  );
  process.stdout.write(
    JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: message } }),
  );
}

function post(input: HookInput, root: string): void {
  const file = repoPath(input.tool_input?.file_path, root);
  if (file === undefined || !/\.(?:[cm]?[jt]sx?)$/u.test(file) || !existsSync(path.join(root, file))) return;
  const result = spawnSync("vp", ["lint", file], { cwd: root, encoding: "utf8", timeout: 120_000 });
  if (result.status === 0) return;
  block(
    `${say(
      "tools/after-edit",
      `${file} が lint で落ちた`,
      "落ちたまま進むと、あとで直す所が増える",
      "下の文を読んで直す",
    )}\n${result.stdout}${result.stderr}`,
  );
}

const input = import.meta.main ? readStdin() : undefined;
if (input !== undefined) {
  const root = process.env.CLAUDE_PROJECT_DIR ?? input.cwd ?? process.cwd();
  if (process.argv[2] === "pre") pre(input, root);
  if (process.argv[2] === "post") post(input, root);
}
