import { describe, expect, it } from "vite-plus/test";
import { readText, repoFiles } from "../scripts/repo-files.ts";
import { keepFields, sendOnce, SENT } from "../src/client/form-action";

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

/** 空に戻す知らせ（React が action のあとで form に送るもの）を送り、止められたかを返す。 */
const resetStopped = (form: EventTarget) => {
  const reset = new Event("reset", { cancelable: true });
  form.dispatchEvent(reset);
  return reset.defaultPrevented;
};

describe("送ったあとも欄を残す（src/client/form-action.ts の keepFields）", () => {
  it("付けたら空に戻す知らせを止め、外したら止めない", () => {
    // Arrange
    const form = new EventTarget();

    // Act
    const detach = keepFields(form);
    const whileAttached = resetStopped(form);
    detach();
    const afterDetach = resetStopped(form);

    // Assert
    expect(whileAttached).toBe(true);
    expect(afterDetach).toBe(false);
  });

  it("form がまだないとき（null）は何もしない", () => {
    // Act
    const detach = keepFields(null);

    // Assert
    expect(detach).not.toThrow();
  });

  it("画面の form は、どれも keepFields を付けている（action のあとで打った値が消えない）", () => {
    // Arrange
    const screens = repoFiles().filter((file) => file.startsWith("src/") && file.endsWith(".tsx"));

    // Act
    const missing = screens.filter((file) => {
      const text = readText(file);
      const forms = text.match(/<(?:Form|form)\b/gu)?.length ?? 0;
      const kept = text.match(/ref=\{keepFields\}/gu)?.length ?? 0;
      return forms !== kept;
    });

    // Assert
    expect(missing, "form の数と ref={keepFields} の数が合わないファイル").toEqual([]);
  });
});
