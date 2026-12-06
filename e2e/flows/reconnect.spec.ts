/**
 * 参加者の回線が切れて戻る（本物のルーム。参加者の WebSocket だけ、切ったり戻したりできる回線 e2e/line.ts を通す）。
 */
import { expect, test } from "../fixtures";
import { FLOW_TIMEOUT, startGame } from "./steps";

test.describe.configure({ timeout: FLOW_TIMEOUT });

test("切れているあいだに司会者が曲名を出しても、つながり直すと参加者にも同じ曲名が出る", async ({ party }) => {
  // Arrange: 曲を待っているあいだに、はなこの回線が切れ、そのあいだに司会者が曲名を出す
  const { code, host } = await party.host();
  const { phone: hanako, line } = await party.joinOnLine(code, "はなこ", "チーム2");
  await startGame(host, hanako);
  await line.cut();
  await expect(hanako.room.reconnecting).toBeVisible();
  await host.host.playNextSong("曲名を表示");
  await host.room.beforeBet.waitFor();
  const title = await host.room.songTitle.textContent();

  // Act
  await line.restore();

  // Assert
  await expect(hanako.room.reconnecting).toBeHidden();
  await expect(hanako.room.songTitle).toHaveText(title!);
});
