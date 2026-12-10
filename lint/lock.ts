/**
 * lint の設定を lint/config-lock.json と比べ、緩めた所を挙げる（test/meta/config-lock.test.ts、scripts/lint-lock.ts）。
 * 強めた所（規則を足す、重くする、禁じる一覧に足す、プラグインを足す）は挙げない。向きの分からない変更（規則の設定の数を変えるなど）は
 * 緩めたものとして挙げ、人に決めてもらう。
 */

/** 緩めた1か所。key は lint/approvals.ts の config の change に書く名前。 */
export type Loosening = { key: string; detail: string };

type Json = null | boolean | number | string | Json[] | JsonObject;
type JsonObject = { [K in string]: Json };
type Config = JsonObject;

const SEVERITY: Record<string, number> = { off: 0, allow: 0, "0": 0, warn: 1, "1": 1, error: 2, deny: 2, "2": 2 };

/** 設定を JSON にそろえる（キーの順を決め、関数などの値を落とす）。 */
export function snapshot(config: unknown): Config {
  const json = toJson(config);
  return json !== null && typeof json === "object" && !Array.isArray(json) ? json : {};
}

/** JSON にできる値だけを、キーの順をそろえて写す（JSON.stringify と同じく、関数や undefined のキーは落とし、配列の中では null にする）。 */
function toJson(value: unknown): Json {
  if (value === null || typeof value === "boolean" || typeof value === "number" || typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => toJson(item));
  }
  if (typeof value !== "object") {
    return null;
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => item !== undefined && typeof item !== "function" && typeof item !== "symbol")
      .toSorted(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, item]) => [key, toJson(item)]),
  );
}

function severityOf(value: Json | undefined): number {
  const head = Array.isArray(value) ? value[0] : value;
  return typeof head === "string" || typeof head === "number" ? (SEVERITY[String(head)] ?? 0) : 0;
}

function optionsOf(value: Json | undefined): Json[] {
  return Array.isArray(value) ? value.slice(1).map((item) => maskMessages(item)) : [];
}

/** 文（message）の言い回しを変えるのは緩めたことにしない。文を空にするのは緩めたことにする。 */
function maskMessages(value: Json): Json {
  if (Array.isArray(value)) return value.map((item) => maskMessages(item));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      key === "message" && typeof item === "string" && item !== "" ? "<message>" : maskMessages(item),
    ]),
  );
}

const same = (a: Json | undefined, b: Json | undefined) => JSON.stringify(a) === JSON.stringify(b);

/** 禁じる一覧の規則（no-restricted-*、forbid-*）。一覧に足すのは強める変更。 */
const isDenyList = (name: string) => /(?:^|\/)(?:no-restricted-|forbid-)/u.test(name);

/** `current` が `locked` の要素を全部含む（禁じる一覧に足すだけの変更）。 */
function contains(locked: Json, current: Json): boolean {
  if (Array.isArray(locked) && Array.isArray(current)) {
    const left = [...current];
    return locked.every((item) => {
      const at = left.findIndex((candidate) => contains(item, candidate));
      if (at === -1) return false;
      left.splice(at, 1);
      return true;
    });
  }
  if (locked !== null && current !== null && typeof locked === "object" && typeof current === "object") {
    if (Array.isArray(locked) || Array.isArray(current)) return false;
    return Object.entries(locked).every(([key, item]) => key in current && contains(item, current[key] ?? null));
  }
  return same(locked, current);
}

/** 禁じる一覧の中で、何を禁じるかを決める名前（ほかの文字の値は、出す文として言い回しを変えてよい）。 */
const STRUCTURAL = new Set([
  "name",
  "names",
  "importNames",
  "allowImportNames",
  "importNamePattern",
  "allowImportNamePattern",
  "group",
  "regex",
  "object",
  "property",
  "element",
  "component",
  "selector",
]);

/** 禁じる一覧の文（どの名前の下でも、何を禁じるかを決めない文字の値）を伏せる。 */
function maskDenyMessages(value: Json, key = ""): Json {
  if (Array.isArray(value)) return value.map((item) => (typeof item === "string" ? item : maskDenyMessages(item)));
  if (typeof value === "string") return key !== "" && !STRUCTURAL.has(key) && value !== "" ? "<message>" : value;
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, maskDenyMessages(item, name)]));
}

function compareRule(where: string, name: string, locked: Json | undefined, current: Json | undefined): Loosening[] {
  const key = `${where}rules["${name}"]`;
  const before = severityOf(locked);
  if (current === undefined) {
    return before === 0 ? [] : [{ key, detail: `消した（前は ${JSON.stringify(locked)}）` }];
  }
  const after = severityOf(current);
  if (locked === undefined) {
    return after < 2 ? [{ key, detail: `${JSON.stringify(current)} で足した（error より弱い）` }] : [];
  }
  if (after < before) return [{ key, detail: `${JSON.stringify(locked)} から ${JSON.stringify(current)} にした` }];
  if (before === 0) return [];
  const lockedOptions = optionsOf(locked);
  const currentOptions = optionsOf(current);
  const kept = isDenyList(name)
    ? contains(
        lockedOptions.map((item) => maskDenyMessages(item)),
        currentOptions.map((item) => maskDenyMessages(item)),
      )
    : same(lockedOptions, currentOptions);
  return kept ? [] : [{ key, detail: `設定を変えた（前は ${JSON.stringify(locked)}）` }];
}

function compareRules(where: string, locked: Json | undefined, current: Json | undefined): Loosening[] {
  const before = asObject(locked);
  const after = asObject(current);
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].toSorted();
  return names.flatMap((name) => compareRule(where, name, before[name], after[name]));
}

function asObject(value: Json | undefined): JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function asList(value: Json | undefined): Json[] {
  return Array.isArray(value) ? value : [];
}

/** 一覧から消した値（プラグインなど、消すと緩むもの）。 */
function removed(where: string, locked: Json | undefined, current: Json | undefined): Loosening[] {
  const now = new Set(asList(current).map((item) => JSON.stringify(item)));
  return asList(locked)
    .filter((item) => !now.has(JSON.stringify(item)))
    .map((item) => ({ key: `${where}[${JSON.stringify(item)}]`, detail: "消した" }));
}

/** 一覧に足した値（ignorePatterns など、足すと緩むもの）。 */
function added(where: string, locked: Json | undefined, current: Json | undefined): Loosening[] {
  return removed(where, current, locked).map((each) => ({ ...each, detail: "足した" }));
}

function compareOptions(locked: Json | undefined, current: Json | undefined): Loosening[] {
  const before = asObject(locked);
  const after = asObject(current);
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].toSorted().flatMap((name) => {
    const was = before[name];
    const now = after[name];
    if (same(was, now)) return [];
    if (was === false && now === true) return [];
    if (typeof was === "string" && typeof now === "string" && (SEVERITY[now] ?? 0) >= (SEVERITY[was] ?? 0)) return [];
    return [{ key: `options.${name}`, detail: `${JSON.stringify(was)} から ${JSON.stringify(now)} にした` }];
  });
}

function compareCategories(locked: Json | undefined, current: Json | undefined): Loosening[] {
  const before = asObject(locked);
  const after = asObject(current);
  return Object.keys(before)
    .toSorted()
    .filter((name) => severityOf(after[name]) < severityOf(before[name]))
    .map((name) => ({
      key: `categories.${name}`,
      detail: `${JSON.stringify(before[name])} から ${JSON.stringify(after[name] ?? null)} にした`,
    }));
}

const overrideName = (override: Json) => JSON.stringify(asList(asObject(override).files));

const OVERRIDE_KEYS = new Set(["files", "rules", "plugins", "jsPlugins"]);

/** glob の、最初の `*` や `{` より前の決まった頭。 */
const literalHead = (glob: string) => glob.slice(0, glob.search(/[*?[{]|$/u));

/**
 * 2つの files が同じファイルにかかりうるか（決まった頭の一方が他方の頭で始まれば、かかりうるとみなす）。
 * 決めきれないときは、かかりうる側に倒す（見落とすより、人に聞くほうがよい）。
 */
function mayOverlap(a: Json | undefined, b: Json | undefined): boolean {
  const heads = (files: Json | undefined) =>
    asList(files).map((glob) => literalHead(typeof glob === "string" ? glob : ""));
  const left = heads(a);
  const right = heads(b);
  return left.some((one) => right.some((other) => one.startsWith(other) || other.startsWith(one)));
}

/**
 * 鍵の上書きにない規則を、上書きで足したとき、それが上書きする元（一番上の rules と、同じファイルにかかりうる前の上書き）。
 * 上書きの規則は元の設定を丸ごと置き換えるので、元より弱いか、元と設定が違えば緩めたことになりうる。
 */
function baselines(locked: Config, files: Json | undefined, earlier: readonly JsonObject[], name: string): Json[] {
  return [
    asObject(locked.rules)[name],
    ...earlier
      .filter((override) => mayOverlap(override.files, files))
      .map((override) => asObject(override.rules)[name]),
  ].filter((value): value is Json => value !== undefined);
}

function compareOverrides(lockedConfig: Config, currentConfig: Config): Loosening[] {
  const locked = asList(lockedConfig.overrides).map((override) => asObject(override));
  const current = asList(currentConfig.overrides).map((override) => asObject(override));
  const before = new Map(locked.map((override) => [overrideName(override), override]));
  const after = new Set(current.map((override) => overrideName(override)));
  const gone = [...before.keys()]
    .filter((name) => !after.has(name))
    .map((name) => ({ key: `overrides[${name}]`, detail: "消したか、files を変えた" }));
  const changed = current.flatMap((now, index) => {
    const name = overrideName(now);
    const was = before.get(name) ?? { files: now.files ?? null };
    const where = `overrides[${name}].`;
    const earlier = current
      .slice(0, index)
      .map((override) => before.get(overrideName(override)))
      .filter((override): override is JsonObject => override !== undefined);
    const wasRules = asObject(was.rules);
    const replacing = Object.keys(asObject(now.rules))
      .filter((rule) => wasRules[rule] === undefined)
      .toSorted()
      .flatMap((rule) =>
        baselines(lockedConfig, now.files, earlier, rule)
          .flatMap((base) => compareRule(where, rule, base, asObject(now.rules)[rule]))
          .slice(0, 1)
          .map((each) => ({ ...each, detail: `${each.detail}（上書きする元より弱い）` })),
      );
    const others = [...new Set([...Object.keys(was), ...Object.keys(now)])]
      .filter((key) => !OVERRIDE_KEYS.has(key) && !same(was[key], now[key]))
      .map((key) => ({
        key: `${where}${key}`,
        detail: `${JSON.stringify(was[key])} から ${JSON.stringify(now[key])} にした`,
      }));
    const own = compareRules(where, was.rules, now.rules);
    return [
      ...own,
      ...replacing.filter((each) => !own.some((found) => found.key === each.key)),
      ...removed(`${where}plugins`, was.plugins, now.plugins),
      ...removed(`${where}jsPlugins`, was.jsPlugins, now.jsPlugins),
      ...others,
    ];
  });
  return [...gone, ...changed, ...reordered(locked, current)];
}

/** 同じ規則を持ち、同じファイルにかかりうる2つの上書きの順を入れ替えた所（後ろの上書きが勝つので、効く設定が変わる）。 */
function reordered(locked: readonly JsonObject[], current: readonly JsonObject[]): Loosening[] {
  const position = new Map(current.map((override, index) => [overrideName(override), index]));
  return locked.flatMap((first, index) =>
    locked.slice(index + 1).flatMap((second) => {
      const [a, b] = [position.get(overrideName(first)), position.get(overrideName(second))];
      if (a === undefined || b === undefined || a < b) return [];
      const shared = Object.keys(asObject(first.rules)).some((rule) => asObject(second.rules)[rule] !== undefined);
      if (!shared || !mayOverlap(first.files, second.files)) return [];
      return [
        {
          key: `overrides.order[${overrideName(first)} ${overrideName(second)}]`,
          detail: "同じ規則を持つ上書きの順を入れ替えた（後ろの上書きが勝つ）",
        },
      ];
    }),
  );
}

const TOP_KEYS = new Set(["rules", "overrides", "plugins", "jsPlugins", "ignorePatterns", "options", "categories"]);

/** `locked`（鍵の形）から `current`（いまの設定）へ、緩めた所を挙げる。 */
export function loosenings(locked: Config, current: Config): Loosening[] {
  const others = [...new Set([...Object.keys(locked), ...Object.keys(current)])]
    .filter((key) => !TOP_KEYS.has(key) && !same(locked[key], current[key]))
    .map((key) => ({ key, detail: `${JSON.stringify(locked[key])} から ${JSON.stringify(current[key])} にした` }));
  return [
    ...compareRules("", locked.rules, current.rules),
    ...compareOverrides(locked, current),
    ...removed("plugins", locked.plugins, current.plugins),
    ...removed("jsPlugins", locked.jsPlugins, current.jsPlugins),
    ...added("ignorePatterns", locked.ignorePatterns, current.ignorePatterns),
    ...compareOptions(locked.options, current.options),
    ...compareCategories(locked.categories, current.categories),
    ...others,
  ];
}

/** 緩めた所を、人が承認した config の行（change が key を含む）で覆えるか。 */
export function uncovered(found: readonly Loosening[], approved: readonly { change: string }[]): Loosening[] {
  return found.filter((each) => !approved.some((entry) => entry.change.includes(each.key)));
}

/** 規則の設定に書いた文（message と、禁じる一覧の文）。lint の文の形を確かめるテスト（test/meta/messages.test.ts）が読む。 */
export function messagesIn(config: Config): { where: string; text: string }[] {
  return [
    ...fromRules("", config.rules),
    ...asList(config.overrides).flatMap((override) =>
      fromRules(`overrides[${overrideName(override)}].`, asObject(override).rules),
    ),
  ];
}

function fromRules(where: string, rules: Json | undefined): { where: string; text: string }[] {
  return Object.entries(asObject(rules)).flatMap(([name, value]) =>
    (Array.isArray(value) ? collect(value.slice(1), isDenyList(name)) : []).map((text) => ({
      where: `${where}rules["${name}"]`,
      text,
    })),
  );
}

/** 文の値を集める（message の下と、禁じる一覧の何を禁じるかを決めない名前の下）。 */
function collect(value: Json, deny: boolean, key = ""): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => (typeof item === "string" ? [] : collect(item, deny)));
  }
  if (typeof value === "string") {
    return key === "message" || (deny && key !== "" && !STRUCTURAL.has(key)) ? [value] : [];
  }
  if (value === null || typeof value !== "object") {
    return [];
  }
  return Object.entries(value).flatMap(([name, item]) => collect(item, deny, name));
}
