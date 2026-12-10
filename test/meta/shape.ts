/**
 * valibot の形を、比べられる値（JSON）に書き出す。保存の形が変わったかを、鍵（test/locks/saved-shape.json）と比べるのに使う。
 */
type Schema = {
  type: string;
  kind?: string;
  entries?: Record<string, Schema>;
  wrapped?: Schema;
  item?: Schema;
  key?: Schema;
  value?: unknown;
  options?: readonly unknown[];
  literal?: unknown;
  pipe?: readonly Schema[];
  requirement?: unknown;
};

export type Shape = string | number | boolean | null | Shape[] | { [key: string]: Shape };

/** 検査の決まり（正規表現、長さなど）を、比べられる文字にする。関数（v.check）の中身は比べない。 */
function requirementOf(requirement: unknown): string {
  if (requirement instanceof RegExp) return requirement.toString();
  if (typeof requirement === "function" || requirement === undefined) return "";
  return JSON.stringify(requirement);
}

export function describeShape(schema: Schema): Shape {
  if (schema.kind !== "schema") return { action: schema.type, requirement: requirementOf(schema.requirement) };
  const shape: Record<string, Shape> = { type: schema.type };
  if (schema.entries) {
    shape.entries = Object.fromEntries(
      Object.entries(schema.entries).map(([name, entry]) => [name, describeShape(entry)]),
    );
  }
  if (schema.wrapped) shape.wrapped = describeShape(schema.wrapped);
  if (schema.item) shape.item = describeShape(schema.item);
  if (schema.type === "record" && schema.key) {
    shape.key = describeShape(schema.key);
    shape.value = describeShape(schema.value as Schema);
  }
  if (schema.options) {
    shape.options = schema.options.map((option) =>
      typeof option === "object" && option !== null ? describeShape(option as Schema) : (option as Shape),
    );
  }
  if ("literal" in schema) shape.literal = schema.literal as Shape;
  if (schema.pipe) shape.pipe = schema.pipe.slice(1).map((action) => describeShape(action));
  return shape;
}

/** 形の中の項目の名前を、道のり（reports[].detail.code など）で並べる。 */
export function keyPaths(shape: Shape, prefix = ""): string[] {
  if (typeof shape !== "object" || shape === null || Array.isArray(shape)) return [];
  const { entries } = shape;
  const own =
    typeof entries === "object" && entries !== null && !Array.isArray(entries)
      ? Object.entries(entries).flatMap(([name, entry]) => [
          `${prefix}${name}`,
          ...keyPaths(entry, `${prefix}${name}.`),
        ])
      : [];
  const inner = [shape.wrapped, shape.item].flatMap((child) =>
    child === undefined ? [] : keyPaths(child, child === shape.item ? `${prefix.replace(/\.$/u, "")}[].` : prefix),
  );
  return [...own, ...inner];
}
