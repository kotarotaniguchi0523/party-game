import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import * as v from "valibot";
import { JoinRoomInputSchema } from "../shared/protocol";
import type { JoinRoomResult, RoomPeek } from "../shared/protocol";
import { RoomCodeSchema, SettingsSchema } from "../shared/rules";
import { loggingFailures } from "./common.server";
import type { Log } from "./log.server";
import { roomOf } from "./room.server";

// 32 ビットから割った余りなら、番号ごとの出やすさの差は無視できる（16 ビットだと 0〜5535 が出やすい）
const randomCode = () => String(crypto.getRandomValues(new Uint32Array(1))[0]! % 10_000).padStart(4, "0");
/** 空いている部屋番号を引き当てるまでの回数。1万通りあるので、ふつうは1回で当たる。 */
const CODE_TRIES = 5;

// 状態を変えるものは POST（既定の GET は中身を URL に載せる）
// ルームの RPC の戻り値には Disposable が混ざり、Start が返せない型と見るので、それを返す関数だけ返す型を書く

/** ルームを作り、4桁の部屋番号を返す。 */
export const createRoom = createServerFn({ method: "POST" })
  .validator(SettingsSchema)
  .handler(async ({ data, context }) => loggingFailures(context.log, async () => claimCode(data, context, CODE_TRIES)));

/** 空いている番号が見つかるまで、1つずつ順に試す（空いていたところでやめる）。 */
async function claimCode(
  settings: v.InferOutput<typeof SettingsSchema>,
  context: { requestId: string; log: Log },
  tries: number,
): Promise<{ code: string }> {
  if (tries === 0) throw new Error("no free room code");
  const code = randomCode();
  const room = await roomOf(code, context.requestId);
  if (await room.create(settings, context.requestId)) {
    context.log.info("room created", { room: code });
    return { code };
  }
  return claimCode(settings, context, tries - 1);
}

/** 参加する前に、チームを選ぶためにルームをのぞく。ルームがなければ経路の「見つかりません」を出させる。 */
export const peekRoom = createServerFn({ method: "POST" })
  .validator(v.object({ code: RoomCodeSchema }))
  .handler(async ({ data, context }): Promise<RoomPeek> =>
    loggingFailures(context.log, async () => {
      const room = await roomOf(data.code, context.requestId);
      const peek = await room.peek();
      if (peek === null) throw notFound();
      return peek;
    }),
  );

/** ニックネームとチームを登録して、参加証を受け取る。ゲームが始まっていれば断られる。 */
export const joinRoom = createServerFn({ method: "POST" })
  .validator(JoinRoomInputSchema)
  .handler(async ({ data: { code, ...member }, context }): Promise<JoinRoomResult> =>
    loggingFailures(context.log, async () => {
      const room = await roomOf(code, context.requestId);
      const result = await room.join(member, context.requestId);
      context.log.info("room join", { room: code, result: "error" in result ? result.error : "joined" });
      return result;
    }),
  );
