import { expect, test } from "../fixtures";
import { FLOW_TIMEOUT } from "./steps";

test.use({ viewport: { width: 360, height: 800 } });
test.describe.configure({ timeout: FLOW_TIMEOUT });

test("進行バーで受付を始め、明細から自分の1枚だけを戻し、中断の返還額を確認する", async ({ party }) => {
  const { host, code } = await party.host();
  const player = await party.join(code, "はなこ", "チーム1");
  const bar = host.page.getByRole("group", { name: "司会の進行" });
  await bar.getByRole("button", { name: "ゲームを開始" }).click();
  await bar.getByRole("button", { name: "曲を選ぶ" }).click();
  await host.host.pickArtist();
  await host.host.playNextSong("盤面を出す");
  await bar.getByRole("button", { name: "BETスタート" }).click();
  await player.room.timer.waitFor();

  await player.room.bet(100, 0);
  await player.room.bet(50, 1);
  await host.room.bet(10, 0);
  await expect(player.room.cards.nth(0)).toHaveAccessibleName(/賭け 110枚、あなた 100枚/u);
  await player.page.getByRole("button", { name: "明細" }).click();
  const dialog = player.page.getByRole("dialog", { name: "チームのBET明細" });
  await expect(dialog).toContainText("たろう");
  await expect(dialog.getByRole("button", { name: /枚を戻す/u })).toHaveCount(2);
  await dialog.getByRole("button", { name: / 100枚を戻す/u }).click();
  await expect(host.room.cards.nth(0)).toHaveAccessibleName(/賭け 10枚、あなた 10枚/u);
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await expect(player.page.getByText(/共有残高/u)).toContainText("940");
  await expect(host.page.getByText(/共有残高/u)).toContainText("940");
  await player.page.getByRole("button", { name: / 50枚を戻す/u }).click();
  await expect(host.page.getByText(/共有残高/u)).toContainText("990");
  await host.host.press("この曲を中断（賭けを全額返還）");
  await expect(host.host.confirm).toContainText("1チーム・1人の合計10枚");
  await host.host.confirm.getByRole("button", { name: "全員に返還してやり直す" }).click();
  await player.room.beforeBet.waitFor();
  await expect(player.page.getByText(/共有残高/u)).toContainText("1,000");
});
