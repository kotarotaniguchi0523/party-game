import { routePartykitRequest } from "partyserver";
import { RoomCodeSchema } from "../shared/rules";
import * as v from "valibot";
import { isSameOrigin, rateLimited } from "./common.server";
import { makeLog, requestIdOf } from "./log.server";
import { writeTelemetry } from "./telemetry.server";

/**
 * /parties/{party}/{name} の WebSocket をルームの Durable Object へつなぐ。
 * party はバインディング名から決まる（ROOM → room）ので、ルームは /parties/room/{部屋番号}。
 * 該当するルームがなければ 404。
 */
export async function routeParty(request: Request, env: Env): Promise<Response> {
  const response = await routePartykitRequest(request, env, {
    // Start のミドルウェア（CSRF の対策、連打対策）は WebSocket の接続を通らないので、ルームを起こす前にここで確かめる
    onBeforeConnect: async (req, lobby) => {
      if (!isSameOrigin(req)) return new Response("Forbidden", { status: 403 });
      if (!v.is(RoomCodeSchema, lobby.name)) return new Response("Not Found", { status: 404 });
      const log = makeLog(env, { requestId: requestIdOf(req) });
      if (await rateLimited(req, env, log)) return new Response(null, { status: 429 });
      // 知らせの分母（ルームの画面がつないだ数）。書くのは Analytics Engine の 1 点だけで、待たず、書けなくても接続は止めない
      writeTelemetry(env, {
        event: "connect",
        fingerprint: "connect",
        severity: "info",
        route: "/room/:code",
        userAgent: req.headers.get("user-agent") ?? "",
      });
    },
    // HTTP でルームを直接たたく口は使わない
    onBeforeRequest: () => new Response("Not Found", { status: 404 }),
  });
  return response ?? new Response("Not Found", { status: 404 });
}
