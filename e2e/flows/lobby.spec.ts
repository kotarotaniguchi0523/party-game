/**
 * ルームを作ってロビーに集まるまで（本物のルーム。端末ごとに別のブラウザのコンテキスト）。
 */
import { expect, test } from "../fixtures";
import { FLOW_TIMEOUT, SHORT } from "./steps";

test.describe.configure({ timeout: FLOW_TIMEOUT });

test("部屋番号から参加した2人が、司会者のロビーのチームの一覧に載り、ロビーには作るときに選んだ設定が出る", async ({
  party,
}) => {
  // Arrange: 司会者が制限時間15秒、5曲でルームを作り、チーム1に参加する
  const { code, host } = await party.host(SHORT);

  // Act
  await party.join(code, "はなこ", "チーム2");
  await party.join(code, "じろう", "チーム1");

  // Assert
  await expect(host.room.lobbyTeams).toContainText("たろう");
  await expect(host.room.lobbyTeams).toContainText("はなこ");
  await expect(host.room.lobbyTeams).toContainText("じろう");
  await expect(host.room.settingValues).toHaveText(["1,000枚", "5曲", "15秒"]);
});

test("司会者がチームを追加すると、参加者のロビーにもチームが増える", async ({ party }) => {
  // Arrange: 最初のチームは3つ
  const { code, host } = await party.host();
  const hanako = await party.join(code, "はなこ", "チーム2");

  // Act
  await host.host.press("チームを追加");

  // Assert
  await expect(hanako.room.lobbyTeams).toContainText("チーム4");
});
