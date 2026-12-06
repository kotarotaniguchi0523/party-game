/**
 * 本物のルームでゲームを進める手順（テストの Arrange で使う）。どれも司会者の操作のあと、参加者の端末にその局面が
 * 見えるまで待ってから返す（決まった時間は待たない）。
 */
import type { Choice } from "../pages/new-room-page";
import type { Phone } from "../pages/phone";

/**
 * flows の1つのテストにとる時間（各ファイルの `test.describe.configure` で使う）。締め切りは本物のルームの時計で来る
 * （制限時間 15秒 + 猶予 3秒）ので、ほかのグループ（30秒）より長くとる。
 */
export const FLOW_TIMEOUT = 90_000;

/** 制限時間を15秒（いちばん短い）、曲数を5曲にした設定。締め切りまで待つテストで使う。 */
export const SHORT: Choice[] = [
  { label: "制限時間", option: "15秒" },
  { label: "曲数", option: "5曲" },
];

/** 制限時間を30秒（いちばん長い）にした設定。締め切りの前に終えたいテストで使う。 */
export const LONG: Choice[] = [{ label: "制限時間", option: "30秒" }];

/** 司会者がゲームを始めて歌手を選ぶ。参加者が「曲を待っています」を見るまで待つ。 */
export async function startGame(host: Phone, player: Phone): Promise<void> {
  await host.host.press("ゲームを開始");
  await player.room.waiting.waitFor();
  await host.host.pickArtist();
}

/** さらに司会者が曲名を出し、BETスタートを押す。参加者に残り時間が出るまで待つ。 */
export async function startBetting(host: Phone, player: Phone): Promise<void> {
  await startGame(host, player);
  await host.host.playNextSong("曲名を表示");
  await player.room.beforeBet.waitFor();
  await host.host.press("BETスタート");
  await player.room.timer.waitFor();
}

/** さらに参加者が最初のカードに100を賭け、締め切り（制限時間と猶予のあと）を待って、司会者が答えを開示する。 */
export async function revealFirstRound(host: Phone, player: Phone): Promise<void> {
  await startBetting(host, player);
  await player.room.bet(100, 0);
  await player.room.closed.waitFor();
  // 「答えを開示」は、サーバーが締め切ってから出る
  await host.host.pressAndConfirm("答えを開示");
  await player.room.roundResult(1).waitFor();
}
