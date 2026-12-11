/**
 * 演出の JS が使うデザイントークン。値は styles の :root から読む。
 * 時間は ms、長さは px で書く（clamp() などは JS で読めないので、ここで読むトークンには使わない）。
 */
type Duration =
  | "--dur-chip-flight"
  | "--dur-chip-stagger"
  | "--dur-chip-settle"
  | "--dur-shake"
  | "--dur-count-delay"
  | "--dur-count";
type Easing = "--ease-throw" | "--ease-fall" | "--ease-settle";
type Length = "--flying-chip" | "--crown-h";

// :root の値は一度だけ読む
const cache = new Map<string, string>();
const read = (name: string) => {
  const hit = cache.get(name);
  if (hit !== undefined) return hit;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (value !== "") cache.set(name, value);
  return value;
};

export const duration = (name: Duration): number => Number.parseFloat(read(name));
export const easing = (name: Easing): string => read(name);
export const length = (name: Length): number => Number.parseFloat(read(name));
