import { createRouter, Link, useRouter } from "@tanstack/react-router";
import { prefersReducedMotion } from "./client/dom";
import { Retry, Stop } from "./components/JoinForm";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    // リンクに指が乗ったら（スマホでは触れたら）、先に読み込んでおく
    defaultPreload: "intent",
    // 経路の移動を View Transitions で見せる。向きは種類（styles の :active-view-transition-type）で分ける
    defaultViewTransition: { types: routeTransition },
    defaultErrorComponent: ErrorPage,
    defaultNotFoundComponent: () => (
      <main className="page">
        <h1>ページが見つかりません</h1>
        <Link to="/" className="button plain">
          トップへ戻る
        </Link>
      </main>
    ),
  });
}

/**
 * 経路の移動の種類。ルームに入るのは enter-room、トップへ戻るのは back、ほかは forward。
 * 最初の表示、同じ経路のまま（loader の流し直し）、動きを減らす設定のときは切り替えの動きを付けない。
 */
function routeTransition({ fromLocation, toLocation, pathChanged }: RouteChange) {
  if (!fromLocation || !pathChanged || prefersReducedMotion()) return false;
  if (toLocation.pathname.startsWith("/room/")) return ["enter-room"];
  return [toLocation.pathname === "/" ? "back" : "forward"];
}
type RouteChange = { fromLocation?: { pathname: string }; toLocation: { pathname: string }; pathChanged: boolean };

/** 経路の読み込みか描画で投げられた例外。もう一度は loader から流し直す */
function ErrorPage() {
  const router = useRouter();
  return (
    <main className="page">
      <Stop text="うまく表示できませんでした">
        <Retry onRetry={() => router.invalidate()}>もう一度試す</Retry>
        <Link to="/" className="button plain">
          トップへ戻る
        </Link>
      </Stop>
    </main>
  );
}
