/**
 * 参加者の回線が切れて戻る（本物のルーム。参加者の WebSocket だけ、切ったり戻したりできる回線 e2e/line.ts を通す）。
 */
import { expect, test } from "../fixtures";
import { FLOW_TIMEOUT, startGame } from "./steps";

test.describe.configure({ timeout: FLOW_TIMEOUT });

test("切れているあいだに司会者が盤面を出しても、つながり直すと参加者にも同じ見出し（歌手名）が出る", async ({
  party,
}) => {
  // Arrange: 曲を待っているあいだに、はなこの回線が切れ、そのあいだに司会者が盤面を出す
  const { code, host } = await party.host();
  const { phone: hanako, line } = await party.joinOnLine(code, "はなこ", "チーム2");
  await startGame(host, hanako);
  await line.cut();
  await expect(hanako.room.reconnecting).toBeVisible();
  await host.host.playNextSong("盤面を出す");
  await host.room.beforeBet.waitFor();
  const title = await host.room.songTitle.textContent();

  // Act
  await line.restore();

  // Assert
  await expect(hanako.room.reconnecting).toBeHidden();
  await expect(hanako.room.songTitle).toHaveText(title!);
});

test("チームを変える札を開いたまま切れたら、札は変えられず、つながっていないわけを読み上げる", async ({ party }) => {
  // Arrange: はなこがチームを変える札を開いたところで、回線が切れる
  const { code } = await party.host();
  const { phone: hanako, line } = await party.joinOnLine(code, "はなこ", "チーム2");
  await hanako.page.getByRole("button", { name: "チームを変更" }).click();
  const teams = hanako.page.getByRole("radiogroup", { name: "チーム" });
  await expect(teams.getByRole("radio", { name: /^チーム2/u })).toBeChecked();
  await line.cut();
  await expect(hanako.room.reconnecting).toBeVisible();

  // Act
  await teams.getByRole("radio", { name: /^チーム1/u }).click({ force: true });

  // Assert
  await expect(teams).toHaveAccessibleDescription(/つながっていないので/u);
  await expect(teams.getByRole("radio", { name: /^チーム2/u })).toBeChecked();
});
