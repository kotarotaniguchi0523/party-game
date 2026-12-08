import type { BrowserContext } from "@playwright/test";
import { TUTORIAL_SEEN_KEY } from "../src/client/tutorial";

/**
 * 端末（ブラウザのコンテキスト）に、遊び方のアニメを見た印を置く。トップは初めての訪問で遊び方のアニメを自動で開くので、
 * それを確かめるテスト（e2e/flows/tutorial.spec.ts）のほかは、どの端末にも先に置いて、画面と見た目の比べを変えない。
 */
export async function markTutorialSeen(context: BrowserContext): Promise<void> {
  await context.addInitScript((key) => localStorage.setItem(key, "1"), TUTORIAL_SEEN_KEY);
}
