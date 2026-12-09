import { createRouter, useRouter } from "@tanstack/react-router";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { followReducedMotion, prefersReducedMotion } from "./client/dom";
import { useReportedError } from "./client/reporter";
import { HomeLink, Retry, Stop } from "./components/JoinForm";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  // 経路の移動は React の外で「動きを減らす」を読むので、端末の中ではアプリのあいだずっと見張る
  if (typeof window !== "undefined") followReducedMotion();
  return createRouter({
    routeTree,
    scrollRestoration: true,
    // リンクに指が乗ったら（スマホでは触れたら）、先に読み込んでおく
    defaultPreload: "intent",
    // 経路の移動を View Transitions で見せる。向きは種類（styles の :active-view-transition-type）で分ける。
    // ルームに入るのは enter-room、トップへ戻るのは back、ほかは forward。
    // 最初の表示、同じ経路のまま（loader の流し直し）、動きを減らす設定のときは切り替えの動きを付けない
    defaultViewTransition: {
      types: ({ fromLocation, toLocation, pathChanged }) => {
        if (!fromLocation || !pathChanged || prefersReducedMotion()) return false;
        if (toLocation.pathname.startsWith("/room/")) return ["enter-room"];
        return [toLocation.pathname === "/" ? "back" : "forward"];
      },
    },
    defaultErrorComponent: ErrorPage,
    defaultNotFoundComponent: () => (
      <main className="page">
        <h1>ページが見つかりません</h1>
        <HomeLink />
      </main>
    ),
  });
}

/** 経路の読み込みか描画で投げられた例外。サーバーへ知らせる。もう一度は loader から流し直す */
function ErrorPage({ error }: ErrorComponentProps) {
  useReportedError(error);
  const router = useRouter();
  return (
    <main className="page">
      <Stop text="うまく表示できませんでした">
        <Retry onRetry={async () => router.invalidate()}>もう一度試す</Retry>
        <HomeLink />
      </Stop>
    </main>
  );
}
