/**
 * 司会者はルームに1人だけ（本物のルーム。司会者と参加者の2台）。ほかの端末で司会者モードをオンにしようとすると、
 * 交代するかを聞かれ、交代すると前の司会者の端末では司会者モードがオフになることを、本物の WebSocket と Durable Object を
 * 通して見る。オン・オフの規則そのものは Vitest（test/room-core.test.ts、test/atoms.test.ts）で確かめる。
 */
import { expect, test } from "../fixtures";
import { FLOW_TIMEOUT } from "./steps";

test.describe.configure({ timeout: FLOW_TIMEOUT });

test("2台目の端末で司会者モードをオンにすると、交代するかを聞かれ、交代すると1台目の司会者モードがオフになる", async ({
  party,
}) => {
  // Arrange: たろうが司会者モードでルームを作り、はなこがチーム2に参加する
  const { code, host } = await party.host();
  const hanako = await party.join(code, "はなこ", "チーム2");
  await expect(host.room.hostOpen).toBeVisible();

  await test.step("はなこが司会者モードをオンにしようとすると、交代するかを聞かれ、まだ交代しない", async () => {
    // Act
    await hanako.room.askHostMode();

    // Assert
    await expect(hanako.room.takeOver).toBeVisible();
    await expect(hanako.room.takeOver).toContainText("現在はたろうさんが司会者モードです");
    await expect(host.room.hostOpen).toBeVisible();
    await expect(hanako.room.hostOpen).toBeHidden();
  });

  await test.step("「交代する」を押すと、はなこが司会者になり、たろうの司会者モードはオフになる", async () => {
    // Act
    await hanako.room.takeOver.getByRole("button", { name: "交代する" }).click();

    // Assert
    await expect(hanako.room.takeOver).toBeHidden();
    await expect(hanako.room.hostOpen).toBeVisible();
    await expect(host.room.hostOpen).toBeHidden();
  });
});
