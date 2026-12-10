/**
 * このリポジトリだけの lint の規則（oxlint の jsPlugins で読む）。文はどれも lint/say.ts の形
 * （[ID] 何が違反か。なぜ: …。代わりに: …）で、消した文書の代わりにエージェントが読む。
 */
import { disables } from "./approvals.ts";
import type { DisableApproval } from "./approvals.ts";
import { say } from "./say.ts";

type Node = { type: string; parent?: Node; [key: string]: unknown };
type Comment = { value: string; loc: { start: { line: number } } };
type Context = {
  filename: string;
  cwd: string;
  report: (descriptor: { node?: Node; loc?: unknown; message: string }) => void;
  sourceCode: { getAllComments: () => Comment[] };
};
type Rule = { meta: { type: "problem"; docs: { description: string } }; create: (context: Context) => object };

function rule(description: string, create: (context: Context) => object): Rule {
  return { meta: { type: "problem", docs: { description } }, create };
}

/** リポジトリの直下からの道のり（/ で区切る）。 */
function relative(context: Context): string {
  const file = context.filename.replaceAll("\\", "/");
  const root = `${context.cwd.replaceAll("\\", "/")}/`;
  return file.startsWith(root) ? file.slice(root.length) : file;
}

function nameOf(node: unknown): string | undefined {
  if (node === null || typeof node !== "object" || !("name" in node)) return undefined;
  return typeof node.name === "string" ? node.name : undefined;
}

function sourceOf(node: Node): unknown {
  const source = node.source as { value?: unknown } | undefined;
  return source?.value;
}

/** react から読み込んだ名前のうち `names` にあるもの（import { useState as s } も追う）。 */
function reactImports(node: Node, names: ReadonlySet<string>) {
  if (sourceOf(node) !== "react") return [];
  const specifiers = (node.specifiers ?? []) as Node[];
  return specifiers
    .filter((specifier) => specifier.type === "ImportSpecifier")
    .map((specifier) => ({
      local: nameOf(specifier.local) ?? "",
      imported: nameOf(specifier.imported) ?? "",
      node: specifier,
    }))
    .filter(({ imported }) => names.has(imported));
}

const REACT_STATE = new Set(["useState", "useReducer", "useSyncExternalStore", "createContext", "useContext"]);

const noReactState = rule("端末の状態を React の中に持たない", (context) => ({
  ImportDeclaration(node: Node) {
    for (const found of reactImports(node, REACT_STATE)) {
      context.report({
        node: found.node,
        message: say(
          "state/no-react-state",
          `${relative(context)} で react の ${found.imported} を読み込んだ`,
          "端末の状態は Jotai の atom に集め、テストを src/client の atom のファイルで書く",
          "src/client の atom のファイルに atom を足し、useAtomValue と useSetAtom で読む。フォームの入力は form の action と useActionState で受け取る（例: src/components/JoinForm.tsx）",
        ),
      });
    }
  },
}));

const HOOKS_FILE = "src/client/hooks.ts";

const hooksFile = rule("フックを作る場所", (context) => {
  const here = relative(context);
  const check = (node: Node, name: string | undefined) => {
    if (here === HOOKS_FILE || name === undefined || !/^use[A-Z]/u.test(name)) return;
    context.report({
      node,
      message: say(
        "state/hooks-file",
        `${here} にフック ${name} を作った`,
        "フックごとに状態の持ち方と購読の仕方が変わり、同じ値を二重に持つ（PR #6 の useOffline、useReducedMotion）",
        "状態は atom にし、外の仕組みとは atom の onMount でつなぐ（例: src/client/device-atoms.ts）。どうしても要るフックは src/client/hooks.ts に置く",
      ),
    });
  };
  return {
    FunctionDeclaration(node: Node) {
      check(node, nameOf(node.id));
    },
    VariableDeclarator(node: Node) {
      const init = node.init as Node | undefined;
      if (init?.type === "ArrowFunctionExpression" || init?.type === "FunctionExpression") check(node, nameOf(node.id));
    },
  };
});

const EFFECTS = new Set(["useEffect", "useLayoutEffect", "useInsertionEffect"]);

/** atom を書き換える関数の名前（useSetAtom の戻り値と、useAtom の2つ目）。 */
function setterNames(node: Node): string[] {
  const init = node.init as Node | undefined;
  if (init?.type !== "CallExpression") return [];
  const callee = nameOf(init.callee);
  const id = node.id as Node;
  if (callee === "useSetAtom" && id.type === "Identifier") return [nameOf(id) ?? ""];
  if (callee !== "useAtom" || id.type !== "ArrayPattern") return [];
  const [, second] = id.elements as (Node | null)[];
  return second?.type === "Identifier" ? [nameOf(second) ?? ""] : [];
}

/** `node` を包む effect の呼び出しの名前（なければ undefined）。 */
function enclosingEffect(node: Node, effects: ReadonlySet<string>): string | undefined {
  for (let up = node.parent; up; up = up.parent) {
    const name = up.type === "CallExpression" ? nameOf(up.callee) : undefined;
    if (name !== undefined && effects.has(name)) return name;
  }
  return undefined;
}

const noAtomSetInEffect = rule("effect の中で atom を書き換えない", (context) => {
  const setters = new Set<string>();
  const effects = new Set<string>();
  return {
    ImportDeclaration(node: Node) {
      for (const { local } of reactImports(node, EFFECTS)) effects.add(local);
    },
    VariableDeclarator(node: Node) {
      for (const name of setterNames(node)) setters.add(name);
    },
    CallExpression(node: Node) {
      const name = nameOf(node.callee);
      const effect = name !== undefined && setters.has(name) ? enclosingEffect(node, effects) : undefined;
      if (effect === undefined) return;
      context.report({
        node,
        message: say(
          "state/no-atom-set-in-effect",
          `${relative(context)} の ${effect} の中で ${name ?? ""} を呼んだ`,
          "描いたあとに状態を直すと、一度古い画面が出てから描き直す",
          "ほかの atom から作れる値は派生の atom（atom((get) => …)）にし、外の出来事は atom の onMount で受ける（例: src/client/device-atoms.ts）",
        ),
      });
    },
  };
});

/** JSX の on〜 に渡した関数の中なら、その属性の名前。 */
function handlerOf(node: Node): string | undefined {
  for (let up = node.parent; up; up = up.parent) {
    if (up.type === "ArrowFunctionExpression" || up.type === "FunctionExpression") {
      const container = up.parent;
      const attribute = container?.type === "JSXExpressionContainer" ? container.parent : undefined;
      const name = attribute?.type === "JSXAttribute" ? nameOf(attribute.name) : undefined;
      return name !== undefined && /^on[A-Z]/u.test(name) ? name : undefined;
    }
  }
  return undefined;
}

const asyncInTransition = rule("押したときの非同期の処理は transition か action で", (context) => ({
  AwaitExpression(node: Node) {
    const handler = handlerOf(node);
    if (handler === undefined) return;
    context.report({
      node,
      message: say(
        "state/async-in-transition",
        `${relative(context)} の ${handler} で直接 await した`,
        "待ちが Suspense と isPending に乗らず、押した印も出ない。待っているあいだの別の操作とも順番が狂う",
        "startTransition(async () => …) で包むか、form の action と useActionState にする（例: src/components/JoinForm.tsx）",
      ),
    });
  },
}));

const formAction = rule("フォームは action で送る", (context) => ({
  JSXAttribute(node: Node) {
    if (nameOf(node.name) !== "onSubmit") return;
    const element = nameOf(node.parent?.name) ?? "form";
    context.report({
      node,
      message: say(
        "state/form-action",
        `${relative(context)} の <${element}> に onSubmit を書いた`,
        "動き出す前（hydrate の前）に打った値を React が拾えない（PR #5 のトップの参加の不具合）",
        "action に関数を渡し、結果と待ちは useActionState で受け取る（例: src/components/JoinForm.tsx）",
      ),
    });
  },
}));

const STORE_FILE = "src/client/store.ts";
const STORE_NAMES = new Set(["createStore", "getDefaultStore", "Provider"]);

const oneStore = rule("Jotai の store は1つ", (context) => ({
  ImportDeclaration(node: Node) {
    const from = sourceOf(node);
    if (typeof from !== "string" || !from.startsWith("jotai") || relative(context) === STORE_FILE) return;
    const specifiers = (node.specifiers ?? []) as Node[];
    for (const specifier of specifiers.filter((each) => STORE_NAMES.has(nameOf(each.imported) ?? ""))) {
      context.report({
        node: specifier,
        message: say(
          "state/one-store",
          `${relative(context)} で jotai の ${nameOf(specifier.imported) ?? ""} を読み込んだ`,
          "store が分かれると、端末の設定（動きを減らす）を store ごとに読み直し、同じ値が食い違う",
          "src/client/store.ts の store を使う。ルームごとの状態は部屋番号ごとの atom（atomFamily）で分ける",
        ),
      });
    }
  },
}));

/** 待ちの印らしい名前（loading、isPending、submitting など）。 */
const WAIT_NAME =
  /^(?:is)?(?:loading|pending|submitting|saving|sending|busy)$|(?:Loading|Pending|Submitting|Saving|Sending)$/iu;

/** `atom(false)` のように、atom を作る関数を真偽値で呼んだか。 */
function makesBooleanAtom(init: Node | undefined): boolean {
  if (init?.type !== "CallExpression" || !(nameOf(init.callee) ?? "").startsWith("atom")) return false;
  const [first] = (init.arguments ?? []) as Node[];
  return first?.type === "Literal" && typeof first.value === "boolean";
}

const noLoadingFlag = rule("待ちの印を自分で持たない", (context) => ({
  VariableDeclarator(node: Node) {
    const name = nameOf(node.id);
    if (name === undefined || !WAIT_NAME.test(name) || !makesBooleanAtom(node.init as Node | undefined)) return;
    context.report({
      node,
      message: say(
        "state/no-loading-flag",
        `${relative(context)} に待ちの印 ${name} を作った`,
        "待ちは React（useTransition の isPending、useActionState の3つ目）と Suspense が持っている。自分で持つと、終わったときに戻し忘れる",
        "startTransition か form の action に乗せ、isPending を読む（例: src/components/JoinForm.tsx）",
      ),
    });
  },
}));

/** Cloudflare と PartyServer が class を求める土台（Durable Object と Worker の入口）。 */
const PLATFORM_BASES = new Set(["Server", "DurableObject", "WorkerEntrypoint"]);
const onPlatform = (node: Node) => PLATFORM_BASES.has(nameOf(node.superClass) ?? "");

const noClass = rule("class を使わない", (context) => {
  const report = (node: Node) => {
    if (onPlatform(node)) return;
    context.report({
      node,
      message: say(
        "code/no-class",
        `${relative(context)} に class を書いた`,
        "関数と閉包で書くと決めている（状態は引数と戻り値で見える形にする）",
        "値を返す関数か、関数を並べたオブジェクトを返す関数にする（例: src/server/room/service/room-core.ts）。Durable Object のように土台が class を求めるときだけ、その土台を継ぐ",
      ),
    });
  };
  return { ClassDeclaration: report, ClassExpression: report };
});

/**
 * lint を外す行（oxlint-disable、eslint-disable）。`rules` は外す規則の名前の並び（ないときは全部）。
 * 複数行の `/* … *\/` では、名前も理由（` -- ` の後ろ）も次の行へ続けて書ける。
 */
export const DISABLE_DIRECTIVE =
  /^\s*(?:oxlint|eslint)-disable(?:-next-line|-line)?(?:\s+(?<rules>[\s\S]*?))?(?:\s+--[\s\S]*)?\s*$/u;

/** 外す行の規則の名前。外す行でなければ undefined、名前がなければ全部（"*"）。 */
export function disabledRules(comment: string): string[] | undefined {
  const match = DISABLE_DIRECTIVE.exec(comment);
  if (!match) return undefined;
  const names = (match.groups?.rules ?? "")
    .replaceAll(/\n\s*\*?/gu, " ")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  return names.length === 0 ? ["*"] : names;
}

type Found = { line: number; rule: string; entry: DisableApproval | undefined };

/** ファイルの中の外す行を、lint/approvals.ts の disables と1つずつ組にする。 */
function matchDisables(context: Context): { here: string; found: Found[] } {
  const here = relative(context);
  const left = disables.filter((entry) => entry.file === here);
  const found = context.sourceCode.getAllComments().flatMap((comment) => {
    const { line } = comment.loc.start;
    return (disabledRules(comment.value) ?? []).map((name) => {
      const index = left.findIndex((entry) => entry.rule === name);
      return { line, rule: name, entry: index === -1 ? undefined : left.splice(index, 1)[0] };
    });
  });
  return { here, found };
}

const at = (line: number) => ({ start: { line, column: 0 }, end: { line, column: 1 } });

const noDisable = rule("lint を外すのは人が承認したときだけ", (context) => ({
  Program() {
    const { here, found } = matchDisables(context);
    for (const { line, rule: name } of found.filter(({ entry }) => entry === undefined)) {
      context.report({
        loc: at(line),
        message: say(
          "meta/no-disable",
          `${here}:${line} で ${name === "*" ? "全部の規則" : name} を外した（lint/approvals.ts に行がない）`,
          "外した決まりはそこから誰も確かめない。lint を外すかどうかは人が決める",
          "コードを直して規則に合わせる。どうしても外すなら lint/approvals.ts の disables に file、rule、reason を書き、approvedBy と approvedAt を null にして人に承認を頼む",
        ),
      });
    }
  },
}));

const disablePending = rule("承認を待っている lint の外し方", (context) => ({
  Program() {
    const { here, found } = matchDisables(context);
    for (const { line, rule: name, entry } of found.filter((each) => each.entry?.approvedBy === null)) {
      context.report({
        loc: at(line),
        message: say(
          "meta/disable-pending",
          `${here}:${line} の ${name} の外し方は人の承認を待っている（理由: ${entry?.reason ?? ""}）`,
          "承認のないまま main に入れない（CI の approvals が落ちる）",
          "コードを直して外す行を消すか、人に lint/approvals.ts の approvedBy と approvedAt を書いてもらう",
        ),
      });
    }
  },
}));

const plugin = {
  meta: { name: "party" },
  rules: {
    "no-react-state": noReactState,
    "hooks-file": hooksFile,
    "no-atom-set-in-effect": noAtomSetInEffect,
    "async-in-transition": asyncInTransition,
    "form-action": formAction,
    "one-store": oneStore,
    "no-class": noClass,
    "no-loading-flag": noLoadingFlag,
    "no-disable": noDisable,
    "disable-pending": disablePending,
  },
};

// oxlint-disable-next-line import/no-default-export -- oxlint は jsPlugins を default export で読む
export default plugin;
