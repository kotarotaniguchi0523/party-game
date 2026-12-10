/**
 * テストが確かめる要件の番号（docs/requirements.md の F と例外）を、テストの meta に載せる。
 * 機械のモデル（test/model）が遷移の meta に書くのと同じ形（`meta: { requirements: [...] }`）。
 * `it(名前, covers("F24", "例外61"), () => …)` と書く。
 */
import type { TaskMeta } from "vite-plus/test";

type Covered = { meta: Partial<TaskMeta> & { requirements: readonly string[] } };

export const covers = (...requirements: string[]): Covered => ({ meta: { requirements } });
