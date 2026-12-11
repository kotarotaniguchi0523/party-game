import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import appCss from "../styles/app.css?url";

/** タブに出す名前。ほかの経路は「画面の名前 | SITE_TITLE」にする */
export const SITE_TITLE = "歌詞ワード・ベッティング";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "theme-color", content: "#0d4a2c" },
      { title: SITE_TITLE },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.ico", sizes: "48x48" },
      { rel: "icon", type: "image/png", href: "/favicon-32x32.png", sizes: "32x32" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
    ],
  }),
  component: () => (
    <RootDocument>
      <Outlet />
    </RootDocument>
  ),
});

function RootDocument({ children }: Readonly<{ children: ReactNode }>) {
  // 画面で起きたエラーをサーバーへ知らせる送り手は、端末の入口（src/client.tsx）が hydration の前に入れる
  return (
    <html lang="ja">
      <head>
        {/* 文字コードは head のいちばん初め（先頭の 1024 バイトの中）に書く */}
        <meta charSet="utf-8" />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}
