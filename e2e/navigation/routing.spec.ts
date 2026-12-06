/**
 * 経路の振る舞い（部屋番号の確かめ、?perf=1、トップからの参加）。画面は撮らない。
 * 参加の流れだけは開発サーバーの本物のルーム（Durable Object）を使い、ほかは偽のサーバー（e2e/fake-server.ts）につなぐ。
 */
import { CODE, viewOf } from "../fake-server";
import { expect, test } from "../fixtures";

test("4桁の数字でない部屋番号は「ルームが見つかりません」を出す", async ({ phone }) => {
  // Act
  await phone.page.goto("/room/12ab");

  // Assert
  await expect(phone.entrance.heading("12ab")).toBeVisible();
  await expect(phone.entrance.alert).toHaveText("ルームが見つかりません");
  await expect(phone.entrance.homeLink).toBeVisible();
});

for (const [query, shown] of [
  ["?perf=1", true],
  ["?perf=0", false],
  ["?perf=abc", false],
  ["", false],
] as const) {
  test(`?perf=1 のときだけ計測の表示を出し、ほかの値では出さない: 「${query}」`, async ({ phone, fakeRoom }) => {
    // Arrange
    await fakeRoom(viewOf(3, "lobby"));

    // Act
    await phone.room.open(CODE, query);
    await expect(phone.room.lobbyTeams).toBeVisible();

    // Assert
    await (shown ? expect(phone.room.perf).toBeVisible() : expect(phone.room.perf).toHaveCount(0));
  });
}

test("トップで部屋番号を打つと、4桁がそろったときに1回だけルームをのぞき、参加するでその参加の画面に入る", async ({
  phone,
  party,
}) => {
  // Arrange
  const { code } = await party.createRoom();
  const calls: string[] = [];
  phone.page.on("request", (request) => {
    if (request.url().includes("/_serverFn/")) calls.push(`${request.url()} ${request.postData() ?? ""}`);
  });
  await phone.home.open();

  // Act: 4桁を打ち（のぞき終わるまで待つ）、1桁消して打ち直し、数字でない文字も打って、参加するを押す
  await phone.home.type(code);
  await expect.poll(() => calls.length).toBe(1);
  await phone.home.roomCode.press("Backspace");
  await phone.home.type(`${code.slice(3)}x`);
  await phone.home.join.click();

  // Assert: のぞいたのは4桁がそろったときの1回だけで、参加の画面はそれで出る
  await expect(phone.page).toHaveURL(new RegExp(`/room/${code}$`, "u"));
  await expect(phone.entrance.heading(code)).toBeVisible();
  await expect(phone.entrance.nickname).toBeVisible();
  expect(calls).toEqual([expect.stringContaining(code)]);
});

test("ルームの参加の画面でニックネームとチームを選んで参加すると、ロビーに入る", async ({ phone, party }) => {
  // Arrange
  const { code } = await party.createRoom();
  await phone.entrance.open(code);

  // Act
  await phone.entrance.joinAs("たろう", "チーム1");

  // Assert: ロビーのチームの一覧に、自分の名前が載る
  await expect(phone.room.lobbyTeams).toContainText("たろう");
  await expect(phone.room.lobbySettings).toBeVisible();
});
