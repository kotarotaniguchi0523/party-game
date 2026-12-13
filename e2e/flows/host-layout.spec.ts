/**
 * 司会者の端末の配置（本物のルーム。司会者と参加者の2台）。上の帯に司会の進行の帯が足されても、下の帯の操作と
 * 「BET受付終了」の札が、ほかのものに重ならず、枠からはみ出さないことを、背の低いスマホの大きさで見る。
 */
import type { Locator } from "@playwright/test";
import { expect, test } from "../fixtures";
import { FLOW_TIMEOUT, startBetting } from "./steps";

test.use({ viewport: { width: 360, height: 640 } });
test.describe.configure({ timeout: FLOW_TIMEOUT });

/** 画面の中の上の端と下の端。 */
const edges = async (target: Locator) => {
  const box = (await target.boundingBox())!;
  return { top: box.y, bottom: box.y + box.height };
};

test("司会者の端末で、BET受付終了の札が上の帯に隠れず、手動発光のボタンの文字が枠に収まる", async ({ party }) => {
  // Arrange: 司会者（たろう）が制限時間15秒でルームを作り、はなこが賭けて、ルームの時計で締め切られる
  const { code, host } = await party.host([{ label: "制限時間", option: "15秒" }]);
  const hanako = await party.join(code, "はなこ", "チーム2");
  await startBetting(host, hanako);
  await hanako.room.closed.waitFor();
  const bar = host.page.getByRole("group", { name: "司会の進行" });

  await test.step("BET受付終了の札は、上の帯と司会の進行の帯の下に出る", async () => {
    // Act
    await bar.getByRole("button", { name: "同期スタート" }).waitFor();

    // Assert
    const banner = await edges(host.room.closed);
    const progress = await edges(bar);
    expect(banner.top).toBeGreaterThanOrEqual(progress.bottom);
  });

  await test.step("同期を始めて手動発光を選んでも、下の帯のボタンの文字は枠に収まる", async () => {
    // Act
    await bar.getByRole("button", { name: "同期スタート" }).click();
    const controls = host.page.getByRole("contentinfo", { name: "歌唱中の操作" });
    await controls.getByRole("button", { name: "手動発光" }).click();

    // Assert: どのボタンも、中身の幅が枠の幅を超えない
    const overflowing = await controls
      .getByRole("button")
      .evaluateAll((buttons) =>
        buttons.filter((button) => button.scrollWidth > button.clientWidth).map((button) => button.textContent),
      );
    expect(overflowing).toEqual([]);
  });
});
