/**
 * 演出の JS が使うデザイントークン。値は styles の :root にだけ書き、ここで読む（JS に同じ数字を持たない）。
 * 長さは ms で書く。
 */
type Duration = "--dur-chip-flight" | "--dur-shake" | "--dur-count-delay" | "--dur-count";
type Easing = "--ease-throw" | "--ease-fall";

const read = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export const duration = (name: Duration) => parseFloat(read(name));
export const easing = (name: Easing) => read(name);
