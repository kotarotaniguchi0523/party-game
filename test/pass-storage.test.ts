/**
 * 参加証の置き場所（src/client/pass.ts）。参加証は部屋番号ごとに端末（localStorage）へ置き、再読み込みしても入り直さずに
 * つなぎ直せるようにする。localStorage は外の境界なので test/fakes.ts の FakeStorage を渡す。
 * 読んだ参加証は手元（モジュールの中）にも持つので、テストごとに別の部屋番号を使う。
 */
import { describe, expect, it } from "vite-plus/test";
import { clearPass, loadPass, savePass } from "../src/client/pass";
import type { Pass } from "../src/shared/protocol";
import { FakeStorage, withLocalStorage } from "./fakes";

const passFor = (code: string): Pass => ({ code, memberId: "m1", token: "secret" });
const keyOf = (code: string) => `party-game:pass:${code}`;

describe("置いて読む", () => {
  it("置いた参加証は、同じ部屋番号で読める", () => {
    // Arrange
    const storage = new FakeStorage();
    withLocalStorage(storage, () => savePass(passFor("1001")));

    // Act
    const pass = withLocalStorage(storage, () => loadPass("1001"));

    // Assert
    expect(pass).toEqual(passFor("1001"));
  });

  it("ほかの部屋番号の参加証は読めない", () => {
    // Arrange
    const storage = new FakeStorage();
    withLocalStorage(storage, () => savePass(passFor("1011")));

    // Act
    const pass = withLocalStorage(storage, () => loadPass("1012"));

    // Assert
    expect(pass).toBeNull();
  });

  it("置いた参加証は、端末にも部屋番号ごとに JSON で書く", () => {
    // Arrange
    const storage = new FakeStorage();

    // Act
    withLocalStorage(storage, () => savePass(passFor("1007")));

    // Assert
    expect(JSON.parse(storage.items.get(keyOf("1007")) ?? "null")).toEqual(passFor("1007"));
  });

  it("再読み込みのあと（手元に持っていない）も、端末に置いた参加証から読める", () => {
    // Arrange: ほかのタブ（前の読み込み）が置いた参加証
    const storage = new FakeStorage();
    storage.items.set(keyOf("1003"), JSON.stringify(passFor("1003")));

    // Act
    const pass = withLocalStorage(storage, () => loadPass("1003"));

    // Assert
    expect(pass).toEqual(passFor("1003"));
  });

  it.for([
    { name: "壊れた JSON", code: "1041", stored: "{" },
    {
      name: "別の部屋番号の参加証",
      code: "1042",
      stored: JSON.stringify({ code: "9999", memberId: "m1", token: "t" }),
    },
    { name: "形の違うもの", code: "1043", stored: "{}" },
  ])("端末に置かれたものが参加証として読めなければ、参加証はないものとする: $name", ({ code, stored }) => {
    // Arrange
    const storage = new FakeStorage();
    storage.items.set(keyOf(code), stored);

    // Act
    const pass = withLocalStorage(storage, () => loadPass(code));

    // Assert
    expect(pass).toBeNull();
  });

  it("消した参加証は、手元からも端末からも消え、もう読めない", () => {
    // Arrange
    const storage = new FakeStorage();
    withLocalStorage(storage, () => savePass(passFor("1005")));

    // Act
    withLocalStorage(storage, () => clearPass("1005"));

    // Assert
    expect(withLocalStorage(storage, () => loadPass("1005"))).toBeNull();
    expect(storage.items.size).toBe(0);
  });
});

describe("保存を切っている端末", () => {
  it("置いても例外にせず、その画面のあいだは手元に持った参加証を読める", () => {
    // Arrange
    const storage = new FakeStorage({ blocked: true });
    withLocalStorage(storage, () => savePass(passFor("1006")));

    // Act
    const pass = withLocalStorage(storage, () => loadPass("1006"));

    // Assert
    expect(pass).toEqual(passFor("1006"));
  });

  it("消しても例外にせず、手元からは消える", () => {
    // Arrange
    const storage = new FakeStorage({ blocked: true });
    withLocalStorage(storage, () => savePass(passFor("1008")));

    // Act
    withLocalStorage(storage, () => clearPass("1008"));

    // Assert
    expect(withLocalStorage(storage, () => loadPass("1008"))).toBeNull();
  });
});
