/** JSON.stringify は undefined、関数、Symbol に undefined を返す（lib の型は string しか返さないとしているので、ここで直す）。 */
const stringify: (value: unknown) => string | undefined = JSON.stringify;

/** 投げられた値を、知らせとログに書く文字にする（JSON にできなければ String）。 */
export function textOf(value: unknown): string {
  try {
    return stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}
