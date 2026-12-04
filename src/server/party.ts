import { routePartykitRequest } from "partyserver";
import { RoomCodeSchema } from "../shared/rules";
import * as v from "valibot";
import { rateLimited } from "./common";
import { makeLog, requestIdOf } from "./log";

/**
 * /parties/{party}/{name} の WebSocket をルームの Durable Object へつなぐ。
 * party はバインディング名から決まる（ROOM → room）ので、ルームは /parties/room/{部屋番号}。
 * 該当しなければ null を返し、呼び出し側で 404 にする。
 */
export function routeParty(request: Request, env: Env): Promise<Response | null> {
  return routePartykitRequest(request, env, {
    // Start のミドルウェア（CSRF の対策、連打対策）は WebSocket の接続を通らないので、ルームを起こす前にここで確かめる
    onBeforeConnect: async (req, lobby) => {
      if (!isSameOrigin(req)) return new Response("Forbidden", { status: 403 });
      if (!v.is(RoomCodeSchema, lobby.name)) return new Response("Not Found", { status: 404 });
      if (await rateLimited(req, env, makeLog(env, requestIdOf(req)))) return new Response(null, { status: 429 });
      return undefined;
    },
    // HTTP でルームを直接たたく口は使わない
    onBeforeRequest: () => new Response("Not Found", { status: 404 }),
  });
}

function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  return origin !== null && origin === new URL(request.url).origin;
}
