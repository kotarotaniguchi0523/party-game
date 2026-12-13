/**
 * 遊べることの通し（本物のルーム。司会者と参加者2人の3台）。作る → 部屋番号で参加 → 開始 → 賭け → 締め切り → 開示 →
 * 次の曲 → 終了 → 最終結果 → もう一度遊ぶ、を1つのルームで続けて通す。
 * 局面ごとのルールと端末の状態は Vitest（test/room-core.test.ts、test/atoms.test.ts）で確かめるので、ここで見るのは、
 * 画面の操作が本物の WebSocket と Durable Object を通って、ほかの端末の画面まで届くこと。
 * 締め切りは本物のルームの時計で来る（制限時間 15秒 + 猶予 3秒）ので、待つのはこの1回だけにする。
 */
import { expect, test } from "../fixtures";
import { FLOW_TIMEOUT, SHORT, startBetting } from "./steps";

test.describe.configure({ timeout: FLOW_TIMEOUT });

test("ルームを作り、2人が部屋番号で参加して、1曲を賭けて開示し、次の曲、終了、もう一度遊ぶまで通せる", async ({
  party,
}) => {
  // Arrange: 司会者（たろう）が制限時間15秒、5曲でルームを作り、チーム1に参加して司会者モードをオンにする
  const { code, host } = await party.host(SHORT);
  const hanako = await party.phone();

  await test.step("はなこはトップで部屋番号を打ち、じろうはルームの URL を開いて参加する", async () => {
    // Act
    await hanako.home.open();
    await hanako.home.type(code);
    await hanako.home.join.click();
    await hanako.entrance.joinAs("はなこ", "チーム2");
    await party.join(code, "じろう", "チーム1");

    // Assert: 司会者のロビーに3人が載り、作るときに選んだ設定が出る
    await expect(hanako.page).toHaveURL(new RegExp(`/room/${code}$`, "u"));
    await expect(host.room.lobbyTeams).toContainText("たろう");
    await expect(host.room.lobbyTeams).toContainText("はなこ");
    await expect(host.room.lobbyTeams).toContainText("じろう");
    await expect(host.room.settingValues).toHaveText(["1,000枚", "5曲", "15秒"]);
  });

  await test.step("BET受付中にはなこが置いたチップが、司会者の盤面のカードにも積まれる", async () => {
    // Arrange: 司会者がゲームを始め、歌手と曲を選んで盤面を出し、BETスタートを押した
    await startBetting(host, hanako);

    // Act
    await hanako.room.bet(100, 0);

    // Assert（チップの並びの説明として、賭けた額と手持ちを読み上げる。どのチップも手持ちを超えないので、使えないわけは出ない）
    await expect(host.room.cards.nth(0)).toHaveAccessibleName(/、賭け 100枚$/u);
    const chips = hanako.page.getByRole("radiogroup", { name: "チップ" });
    await expect(chips).toHaveAccessibleDescription(/共有残高/u);
    await expect(chips).not.toHaveAccessibleDescription(/使えません/u);
  });

  await test.step("締め切りのあとに司会者が答え合わせすると、司会者とはなこにラウンド1の結果が出る", async () => {
    // Arrange: ルームの時計で締め切られる
    await hanako.room.closed.waitFor();

    // Act
    const bar = host.page.getByRole("group", { name: "司会の進行" });
    await bar.getByRole("button", { name: "同期スタート" }).click();
    await bar.getByRole("button", { name: "答え合わせ" }).click();
    await host.host.confirm.getByRole("button", { name: "はい" }).click();

    // Assert
    await expect(hanako.room.roundResult(1)).toBeVisible();
    await expect(host.room.roundResult(1)).toBeVisible();
  });

  await test.step("司会者が結果の画面から別の歌手の曲を選ぶと、はなこに2曲目の盤面が出る", async () => {
    // Arrange: 歌手ごとの曲は1曲（全3ゲーム・3曲で、各ゲームが別の歌手）。曲の一覧では、流した曲は選べなくなっている
    await host.host.open();
    await expect(host.host.songs.getByRole("radio").first()).toBeDisabled();

    // Act: まだ流していない最初の曲（次の歌手の曲）を選ぶ。歌手の切り替えと曲名の表示が続けて送られる
    await host.host.playSong();

    // Assert
    await expect(hanako.room.round("ラウンド 2/5")).toBeVisible();
    await expect(hanako.room.beforeBet).toBeVisible();
  });

  await test.step("司会者が盤面を取り消してゲームを終了すると、はなこに最終結果が出る", async () => {
    // Arrange: 盤面を取り消して、曲を待つ局面に戻す
    await host.host.press("元に戻す（選曲前へ）");
    await hanako.room.waiting.waitFor();

    // Act
    await host.host.pressAndConfirm("ゲームを終了");

    // Assert
    await expect(hanako.room.winnerCoins).toBeVisible();
  });

  await test.step("最終結果のあと司会者がもう一度遊ぶと、3人のままロビーに戻る", async () => {
    // Act
    await host.host.pressAndConfirm("もう一度遊ぶ");

    // Assert
    await expect(hanako.room.lobbyTeams).toContainText("たろう");
    await expect(hanako.room.lobbyTeams).toContainText("はなこ");
    await expect(hanako.room.lobbyTeams).toContainText("じろう");
  });
});
