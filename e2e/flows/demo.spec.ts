/**
 * ロビーから開くデモ（ルール説明）。本物のルームで、司会者と参加者の2台の端末を使う。
 */
import { expect, test } from "../fixtures";
import type { Phone } from "../pages/phone";
import type { Party } from "../party";
import { FLOW_TIMEOUT } from "./steps";

test.describe.configure({ timeout: FLOW_TIMEOUT });

/** 司会者と参加者（はなこ）がロビーにそろい、司会者がデモを始めた局面。はなこの端末に「練習」が出るまで待つ。 */
async function demo(party: Party): Promise<{ host: Phone; hanako: Phone }> {
  const { code, host } = await party.host();
  const hanako = await party.join(code, "はなこ", "チーム2");
  await host.host.press("デモ（ルール説明）");
  await hanako.room.practice.waitFor();
  return { host, hanako };
}

test("デモで参加者がカードにチップを置くと、司会者の盤面のそのカードにも積まれる", async ({ party }) => {
  // Arrange
  const { host, hanako } = await demo(party);

  // Act
  await hanako.room.bet(100, 2);

  // Assert
  await expect(host.room.cards.nth(2)).toHaveAccessibleName(/、賭け 100枚$/u);
});

test("デモの答えを開示すると、参加者の盤面に練習の答えが出る", async ({ party }) => {
  // Arrange
  const { host, hanako } = await demo(party);
  await hanako.room.bet(100, 2);

  // Act
  await host.host.press("答えを開示（デモ）");

  // Assert
  await expect(hanako.room.practiceAnswers).toBeVisible();
});

test("司会者がデモを終えると、参加者はロビーに戻る", async ({ party }) => {
  // Arrange
  const { host, hanako } = await demo(party);

  // Act
  await host.host.press("デモ終了");

  // Assert
  await expect(hanako.room.lobbyTeams).toContainText("はなこ");
  await expect(hanako.room.practice).toBeHidden();
});
