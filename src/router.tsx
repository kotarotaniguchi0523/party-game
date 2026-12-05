import { createRouter, Link, useRouter } from "@tanstack/react-router";
import { Button } from "react-aria-components";
import { Stop } from "./components/JoinForm";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  return createRouter({
    routeTree,
    scrollRestoration: true,
    // リンクに指が乗ったら（スマホでは触れたら）、先に読み込んでおく
    defaultPreload: "intent",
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

/** 経路の読み込みか描画で投げられた例外。もう一度は loader から流し直す */
function ErrorPage() {
  const router = useRouter();
  return (
    <main className="page">
      <Stop text="うまく表示できませんでした">
        <Button className="button plain" onPress={() => router.invalidate()}>
          もう一度試す
        </Button>
        <Link to="/" className="button plain">
          トップへ戻る
        </Link>
      </Stop>
    </main>
  );
}
