import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import appCss from "../styles/app.css?url";

/** タブに出す名前。ほかの経路は「画面の名前 | SITE_TITLE」にする */
export const SITE_TITLE = "歌詞ワード・ベッティング";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      // HTML の文字コードの名前。Node のエンコーディング名（utf8）の規則は当てはまらない
      // oxlint-disable-next-line unicorn/text-encoding-identifier-case -- HTML の charset の値 utf-8 で、Node のエンコーディング名（utf8）の規則は当てはまらない
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "theme-color", content: "#0d4a2c" },
      { title: SITE_TITLE },
    ],
    links: [{ rel: "stylesheet", href: appCss }],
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
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}
