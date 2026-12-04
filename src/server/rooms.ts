import { createServerFn } from "@tanstack/react-start";
import { env } from "cloudflare:workers";
import { getServerByName } from "partyserver";
import * as v from "valibot";
import { JoinRoomInputSchema, type JoinRoomResult, type PeekRoomResult } from "../shared/protocol";
import { RoomCodeSchema, SettingsSchema } from "../shared/rules";
import type { Room } from "./room";

// 同じ Worker の Durable Object へのバインディングは cloudflare.config.ts から型が付かない（worker を名前で指すため）ので、ここで1回だけ付ける
const roomOf = (code: string) => getServerByName(env.ROOM as DurableObjectNamespace<Room>, code);

const randomCode = () => String(crypto.getRandomValues(new Uint16Array(1))[0]! % 10_000).padStart(4, "0");
/** 空いている部屋番号を引き当てるまでの回数。1万通りあるので、ふつうは1回で当たる。 */
const CODE_TRIES = 5;

// 状態を変えるものは POST（既定の GET は中身を URL に載せる）

/** ルームを作り、4桁の部屋番号を返す。 */
export const createRoom = createServerFn({ method: "POST" })
  .validator(SettingsSchema)
  .handler(async ({ data, context }): Promise<{ code: string }> => {
    for (let i = 0; i < CODE_TRIES; i++) {
      const code = randomCode();
      const room = await roomOf(code);
      if (await room.create(data)) {
        context.log.info("room created", { room: code });
        return { code };
      }
    }
    throw new Error("no free room code");
  });

/** 参加する前に、チームを選ぶためにルームをのぞく。 */
export const peekRoom = createServerFn({ method: "POST" })
  .validator(v.object({ code: RoomCodeSchema }))
  .handler(async ({ data }): Promise<PeekRoomResult> => {
    const room = await roomOf(data.code);
    return (await room.peek()) ?? { error: "notFound" };
  });

/** ニックネームとチームを登録して、参加証を受け取る。ゲームが始まっていれば断られる。 */
export const joinRoom = createServerFn({ method: "POST" })
  .validator(JoinRoomInputSchema)
  .handler(async ({ data: { code, ...member }, context }): Promise<JoinRoomResult> => {
    const room = await roomOf(code);
    const result = await room.join(member);
    context.log.info("room join", { room: code, result: "error" in result ? result.error : "joined" });
    return result;
  });
