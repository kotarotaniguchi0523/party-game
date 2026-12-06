/**
 * ゲームを始めてから、賭け、締め切り、開示、次の曲、最終結果、もう一度遊ぶまで（本物のルーム。司会者と参加者の2台）。
 * 締め切りは本物のルームの時計で来るので、締め切りを待つテストは制限時間をいちばん短く（15秒）する。
 */
import { expect, test } from "../fixtures";
import { FLOW_TIMEOUT, LONG, revealFirstRound, SHORT, startBetting, startGame } from "./steps";

test.describe.configure({ timeout: FLOW_TIMEOUT });

test("BET受付中に置いたチップを取り消すと、手持ちに戻り、司会者の盤面のカードからも消える", async ({ party }) => {
  // Arrange: はなこが2枚目のカードに50を置き、司会者の盤面にも積まれた
  const { code, host } = await party.host(LONG);
  const hanako = await party.join(code, "はなこ", "チーム2");
  await startBetting(host, hanako);
  await hanako.room.bet(50, 1);
  await expect(host.room.cards.nth(1)).toHaveAccessibleName(/、賭け 50枚$/u);

  // Act
  await hanako.room.undo.click();

  // Assert
  await expect(hanako.room.spendable).toHaveText("手持ち 1,000");
  await expect(host.room.cards.nth(1)).toHaveAccessibleName(/倍$/u);
});

test("締め切ったあとに司会者が答えを開示すると、司会者と参加者にラウンド1の結果が出る", async ({ party }) => {
  // Arrange: はなこが最初のカードに100を置き、締め切りを待つ
  const { code, host } = await party.host(SHORT);
  const hanako = await party.join(code, "はなこ", "チーム2");
  await startBetting(host, hanako);
  await hanako.room.bet(100, 0);
  await hanako.room.closed.waitFor();

  // Act
  await host.host.pressAndConfirm("答えを開示");

  // Assert
  await expect(hanako.room.roundResult(1)).toBeVisible();
  await expect(host.room.roundResult(1)).toBeVisible();
});

test("結果のあと司会者が次の曲を出すと、参加者に2曲目の曲名が出る", async ({ party }) => {
  // Arrange
  const { code, host } = await party.host(SHORT);
  const hanako = await party.join(code, "はなこ", "チーム2");
  await revealFirstRound(host, hanako);

  // Act
  await host.host.playNextSong("次の曲へ");

  // Assert
  await expect(hanako.room.round("ラウンド 2/5")).toBeVisible();
  await expect(hanako.room.beforeBet).toBeVisible();
});

test("司会者がゲームを終了すると、参加者に最終結果が出る", async ({ party }) => {
  // Arrange: 曲を待っているところ
  const { code, host } = await party.host();
  const hanako = await party.join(code, "はなこ", "チーム2");
  await startGame(host, hanako);

  // Act
  await host.host.pressAndConfirm("終了");

  // Assert
  await expect(hanako.room.winnerCoins).toBeVisible();
});

test("最終結果のあと司会者がもう一度遊ぶと、同じメンバーのままロビーに戻る", async ({ party }) => {
  // Arrange
  const { code, host } = await party.host();
  const hanako = await party.join(code, "はなこ", "チーム2");
  await startGame(host, hanako);
  await host.host.pressAndConfirm("終了");
  await hanako.room.winnerCoins.waitFor();

  // Act
  await host.host.pressAndConfirm("もう一度遊ぶ");

  // Assert
  await expect(hanako.room.lobbyTeams).toContainText("はなこ");
  await expect(hanako.room.lobbyTeams).toContainText("たろう");
});
