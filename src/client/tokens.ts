/**
 * 演出の JS が使うデザイントークン。値は styles の :root にだけ書き、ここで読む（JS に同じ数字を持たない）。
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

const read = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export const duration = (name: Duration): number => Number.parseFloat(read(name));
export const easing = (name: Easing): string => read(name);
export const length = (name: Length): number => Number.parseFloat(read(name));
