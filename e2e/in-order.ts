/**
 * 画面の操作を1つずつ順に行う（前の操作が終わってから次を始める）。並べて押すと、どれが先に効くか決まらない。
 * ループの中で待つ（no-await-in-loop）代わりに、先頭を済ませてから残りを同じように行う。
 */
export async function inOrder<T>(items: readonly T[], act: (item: T) => Promise<void>): Promise<void> {
  const [first, ...rest] = items;
  if (first === undefined) return;
  await act(first);
  await inOrder(rest, act);
}
