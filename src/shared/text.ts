/** 投げられた値を、知らせとログに書く文字にする（JSON にできなければ String）。 */
export function textOf(value: unknown): string {
  try {
    // JSON.stringify は undefined、関数、Symbol に undefined を返す（lib の型は string しか返さないとしている）
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- JSON.stringify は undefined や関数で undefined を返すが、型は string なので規則が要らない条件とみなす
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}
