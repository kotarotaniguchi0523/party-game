import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { clearPass, loadPass, savePass } from "../src/client/pass";
import type { Pass } from "../src/shared/protocol";

// 参加証は部屋番号ごとに端末（localStorage）へ置き、再読み込みしても入り直さずにつなぎ直せるようにする。
// localStorage は外の境界なので、メモリに置く偽物にする。保存を切っている端末（触ると例外）も偽物で作る

/** メモリに置く localStorage。`blocked` なら、保存を切った端末のように触るたびに投げる。 */
function memoryStorage(blocked = false) {
  const items = new Map<string, string>();
  const guard = () => {
    if (blocked) throw new DOMException("blocked", "SecurityError");
  };
  return {
    items,
    getItem: (key: string) => {
      guard();
      return items.get(key) ?? null;
    },
    setItem: (key: string, value: string) => {
      guard();
      items.set(key, value);
    },
    removeItem: (key: string) => {
      guard();
      items.delete(key);
    },
  };
}

let storage: ReturnType<typeof memoryStorage>;
const useStorage = (next: ReturnType<typeof memoryStorage>) => {
  storage = next;
  Object.defineProperty(globalThis, "localStorage", { value: next, configurable: true, writable: true });
};
// 参加証は読んだあと手元にも持つので、テストごとに別の部屋番号を使う
const passFor = (code: string): Pass => ({ code, memberId: "m1", token: "secret" });

beforeEach(() => {
  useStorage(memoryStorage());
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, "localStorage");
});

describe("置いて読む", () => {
  it("置いた参加証は、同じ部屋番号で読める。ほかの部屋番号では読めない", () => {
    // Arrange
    const code = "1001";
    savePass(passFor(code));

    // Act
    const same = loadPass(code);
    const other = loadPass("1002");

    // Assert
    expect(same).toEqual(passFor(code));
    expect(other).toBeNull();
  });

  it("置いた参加証は、端末（localStorage）にも部屋番号ごとに書く", () => {
    // Arrange
    const code = "1007";

    // Act
    savePass(passFor(code));

    // Assert
    expect(JSON.parse(storage.items.get(`party-game:pass:${code}`)!)).toEqual(passFor(code));
  });

  it("再読み込みのあと（手元に持っていない）も、端末に置いた参加証から読める", () => {
    // Arrange: ほかのタブが置いた参加証
    const code = "1003";
    storage.items.set(`party-game:pass:${code}`, JSON.stringify(passFor(code)));

    // Act
    const pass = loadPass(code);

    // Assert
    expect(pass).toEqual(passFor(code));
  });

  it("壊れた参加証や、別の部屋番号の参加証が置かれていたら、参加証はないものとする", () => {
    for (const stored of ["{", JSON.stringify({ code: "9999", memberId: "m1", token: "t" }), "{}"]) {
      // Arrange
      const code = "1004";
      storage.items.set(`party-game:pass:${code}`, stored);

      // Act
      const pass = loadPass(code);

      // Assert
      expect(pass, stored).toBeNull();
    }
  });

  it("消した参加証は、もう読めない", () => {
    // Arrange
    const code = "1005";
    savePass(passFor(code));

    // Act
    clearPass(code);

    // Assert
    expect(loadPass(code)).toBeNull();
    expect(storage.items.size).toBe(0);
  });
});

describe("保存を切っている端末", () => {
  it("例外にせず、その画面のあいだは置いた参加証を読める", () => {
    // Arrange
    useStorage(memoryStorage(true));
    const code = "1006";

    // Act
    savePass(passFor(code));
    const pass = loadPass(code);
    clearPass(code);

    // Assert
    expect(pass).toEqual(passFor(code));
    expect(loadPass(code)).toBeNull();
  });
});
