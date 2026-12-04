import { createServerFn } from "@tanstack/react-start";
import { env } from "cloudflare:workers";
import { getServerByName } from "partyserver";
import { CreateRoomInput, JoinInput } from "../shared/schema";
import { generateRoomCode } from "../shared/room-code";
import { makeLog } from "./log";
import type { Room } from "./room";

// 状態を変えるので POST（既定の GET は中身を URL の ?payload= に載せる）
export const createRoom = createServerFn({ method: "POST" })
  .validator(CreateRoomInput)
  .handler(async ({ data, context }) => {
    // 仮: 部屋番号の重複確認とルームの初期化はルームの実装で入れる
    const code = generateRoomCode();
    const room = await getServerByName(rooms(), code);
    const info = await room.describe(context.requestId);
    makeLog(env, context.requestId).info("room created", { room: code, settings: data });
    return { code: info.room, requestId: context.requestId };
  });

export const joinRoom = createServerFn({ method: "POST" })
  .validator(JoinInput)
  .handler(async ({ data, context }) => {
    // 仮: ルームに MEMBER.JOIN を送り、参加証を返す
    const room = await getServerByName(rooms(), data.code);
    await room.describe(context.requestId);
    return { code: data.code, pass: crypto.randomUUID() };
  });

// 同じ Worker の Durable Object へのバインディングは cloudflare.config.ts から型が付かない（worker を名前で指すため）ので、ここで 1 回だけ付ける
const rooms = () => env.ROOM as DurableObjectNamespace<Room>;
