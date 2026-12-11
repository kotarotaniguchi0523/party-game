/**
 * ゲーム設定の札のうち、選ばれている札を読む（src/client/chosen-settings.ts）。動き出す前に押した札を、/new が動き出したときに拾う。
 * ページの代わりに、選ばれている札（name と値）だけを持つ偽物を渡す。
 */
import { createStore } from "jotai/vanilla";
import { describe, expect, it } from "vite-plus/test";
import { chosenIn, chosenInForm } from "../src/client/chosen-settings";
import * as atoms from "../src/client/device-atoms";
import type { Root } from "../src/client/chosen-settings";
import { DEFAULT_SETTINGS } from "../src/shared/rules";
import type { Settings } from "../src/shared/rules";
import { withDocument } from "./fakes";

/** 項目ごとに選ばれている札の値を持つページ。`input[name="…"]:checked` だけに答える。 */
function page(checked: Record<string, string>): Root {
  const querySelector = (selector: string) => {
    const name = /^input\[name="(?<name>\w+)"\]:checked$/u.exec(selector)?.groups?.name;
    const value = name === undefined ? undefined : checked[name];
    return value === undefined ? null : { value };
  };
  return { querySelector };
}

describe("動き出す前に押した設定の札", () => {
  it("項目ごとに、選ばれている札の値を設定にする", () => {
    // Act
    const settings = chosenIn(page({ initialCoins: "1500", songCount: "5", betSeconds: "30" }), DEFAULT_SETTINGS);

    // Assert
    expect(settings).toEqual({ initialCoins: 1500, songCount: 5, betSeconds: 30 });
  });

  it("選ばれていない項目は、現在の設定のまま", () => {
    // Act
    const settings = chosenIn(page({ songCount: "15" }), DEFAULT_SETTINGS);

    // Assert
    expect(settings).toEqual({ ...DEFAULT_SETTINGS, songCount: 15 });
  });

  it("その項目で選べない値は使わない（ほかの項目の値も）", () => {
    // Act
    const settings = chosenIn(page({ initialCoins: "5", songCount: "1000", betSeconds: "abc" }), DEFAULT_SETTINGS);

    // Assert
    expect(settings).toEqual(DEFAULT_SETTINGS);
  });

  it("どの項目も現在の設定と同じなら、現在の設定をそのまま返す（描き直さない）", () => {
    // Arrange
    const now = { ...DEFAULT_SETTINGS };

    // Act
    const settings = chosenIn(page({ initialCoins: String(now.initialCoins), songCount: String(now.songCount) }), now);

    // Assert
    expect(settings).toBe(now);
  });

  it.each<{ name: string; checked: Record<string, string>; change: Partial<Settings> }>([
    { name: "最初のコイン", checked: { initialCoins: "1500" }, change: { initialCoins: 1500 } },
    { name: "曲数", checked: { songCount: "5" }, change: { songCount: 5 } },
    { name: "賭けの時間", checked: { betSeconds: "30" }, change: { betSeconds: 30 } },
  ])("$name だけ違っても、新しい設定にする", ({ checked, change }) => {
    // Act
    const settings = chosenIn(page(checked), DEFAULT_SETTINGS);

    // Assert
    expect(settings).toEqual({ ...DEFAULT_SETTINGS, ...change });
  });
});

describe("ルームを作成ときに送った設定のフォーム", () => {
  it("フォームで選ばれている札で作る（動き出す前に押した札を拾いそこねても）", () => {
    // Arrange
    const form = new FormData();
    form.set("initialCoins", "1500");
    form.set("songCount", "5");

    // Act
    const settings = chosenInForm(form, DEFAULT_SETTINGS);

    // Assert
    expect(settings).toEqual({ ...DEFAULT_SETTINGS, initialCoins: 1500, songCount: 5 });
  });

  it("その項目で選べない値と、文字でない値は使わない", () => {
    // Arrange
    const form = new FormData();
    form.set("songCount", "1000");
    form.set("betSeconds", new Blob(["30"]));

    // Act
    const settings = chosenInForm(form, DEFAULT_SETTINGS);

    // Assert
    expect(settings).toBe(DEFAULT_SETTINGS);
  });
});

describe("ゲーム設定の画面（/new）で選んでいる設定", () => {
  it("画面が動き出して読み始めたら押した札を拾い、画面を離れたら初めの設定に戻す", () => {
    // Arrange
    const store = createStore();
    const leave = withDocument(page({ songCount: "15" }), () =>
      store.sub(atoms.newRoomSettings, () => {
        // /new
      }),
    );
    const picked = store.get(atoms.newRoomSettings);

    // Act
    leave();

    // Assert
    expect(picked).toEqual({ ...DEFAULT_SETTINGS, songCount: 15 });
    expect(store.get(atoms.newRoomSettings)).toEqual(DEFAULT_SETTINGS);
  });
});
