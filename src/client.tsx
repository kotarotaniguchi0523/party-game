/**
 * 端末の入口（TanStack Start が src/client.tsx を見つけて、既定の入口の代わりに使う）。既定の入口と同じく document を
 * hydrate するが、その前に知らせの送り手を入れ、React の口（hydrateRoot の onCaughtError、onUncaughtError、onRecoverableError）を
 * 送り手につなぐ。hydration のあいだに起きた失敗も知らせるため、入れるのは hydrate より前にする。
 *
 * コンソールへの出し方は React の既定に合わせる。境界が受けたものは console.error、投げ出したものと、hydration で立て直したものは
 * reportError（ブラウザのふつうの「Uncaught」の形。window の error にもなるが、同じ例外は送り手が数えない）。
 */
import { StartClient } from "@tanstack/react-start/client";
import { startTransition, StrictMode } from "react";
import { hydrateRoot } from "react-dom/client";
import { reactProblem } from "./client/report";
import type { Problem } from "./client/report";
import { installReporter, reportProblem } from "./client/reporter";

installReporter();

const tell = (problem: Problem | null) => {
  if (problem) reportProblem(problem);
};

startTransition(() => {
  hydrateRoot(
    document,
    <StrictMode>
      <StartClient />
    </StrictMode>,
    {
      onCaughtError: (error) => {
        tell(reactProblem("caught", error));
        // React の既定と同じく、境界が受けた例外もコンソールに出す（画面は経路の画面になり、開発中に元の例外を読めるように）
        // oxlint-disable-next-line eslint/no-console -- 境界が受けた例外を React の既定と同じくコンソールに出す（開発中に元の例外を読むため）
        console.error(error);
      },
      onUncaughtError: (error) => {
        tell(reactProblem("uncaught", error));
        reportError(error);
      },
      onRecoverableError: (error) => {
        tell(reactProblem("recoverable", error));
        reportError(error);
      },
    },
  );
});
