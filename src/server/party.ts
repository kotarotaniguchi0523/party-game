import { routePartykitRequest } from "partyserver";

/**
 * /parties/{party}/{name} の WebSocket をルームの Durable Object へつなぐ。
 * party はバインディング名から決まる（ROOM → room）ので、ルームは /parties/room/{部屋番号}。
 * 該当しなければ null を返し、呼び出し側で 404 にする。
 */
export function routeParty(request: Request, env: Env): Promise<Response | null> {
  return routePartykitRequest(request, env, {
    // CSRF の対策（Start のミドルウェア）は WebSocket の接続を見ないので、ここで自分のサイトからの接続だけを通す
    onBeforeConnect: (req) => (isSameOrigin(req) ? undefined : new Response("Forbidden", { status: 403 })),
    // HTTP でルームを直接たたく口は使わない
    onBeforeRequest: () => new Response("Not Found", { status: 404 }),
  });
}

function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  return origin !== null && origin === new URL(request.url).origin;
}
