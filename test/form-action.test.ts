import { describe, expect, it } from "vite-plus/test";
import { sendOnce, SENT } from "../src/client/form-action";

/** React の useActionState と同じく、並んだ送信を、前の送信が終わってから前の戻り値を渡して1つずつ流す。 */
async function submitInTurn<State>(
  action: (previous: State | typeof SENT, form: FormData) => Promise<State | typeof SENT>,
  initial: State,
  forms: readonly FormData[],
): Promise<State | typeof SENT> {
  let queued: Promise<State | typeof SENT> = Promise.resolve(initial);
  for (const form of forms) queued = queued.then(async (previous) => action(previous, form));
  return queued;
}

const nicknameIn = (form: FormData) => {
  const nickname = form.get("nickname");
  return typeof nickname === "string" ? nickname : "";
};

const formOf = (nickname: string) => {
  const form = new FormData();
  form.set("nickname", nickname);
  return form;
};

describe("送信を1回にする（src/client/form-action.ts の sendOnce）", () => {
  it("送れたら、待つあいだに並んだ2回目の送信は送らない", async () => {
    // Arrange
    const sent: string[] = [];
    const action = sendOnce(async (_previous: string | null, form: FormData) => {
      sent.push(nicknameIn(form));
      return SENT;
    });

    // Act
    const state = await submitInTurn(action, null, [formOf("たろう"), formOf("たろう")]);

    // Assert
    expect(sent).toEqual(["たろう"]);
    expect(state).toBe(SENT);
  });

  it("断られたら、次の送信は送る（押し直せる）", async () => {
    // Arrange
    const sent: string[] = [];
    const answers: (string | typeof SENT)[] = ["満員です", SENT];
    const action = sendOnce(async (_previous: string | null, form: FormData) => {
      sent.push(nicknameIn(form));
      return answers[sent.length - 1] ?? null;
    });

    // Act
    const state = await submitInTurn(action, null, [formOf("たろう"), formOf("じろう"), formOf("さぶろう")]);

    // Assert
    expect(sent).toEqual(["たろう", "じろう"]);
    expect(state).toBe(SENT);
  });
});
