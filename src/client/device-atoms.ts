/**
 * ルームの状態を読まない atom。端末の設定と、ゲーム設定の画面とルームの入口の入力は store.ts の deviceStore に置き、ルームの
 * 外でも、ルームを出入りしても同じものを読む。ルームの画面の中だけで覚える値（`draft` で作る、選びかけや演出の進み具合）は、
 * 読む画面の store（ルームの store）に入り、atoms.ts から読む。
 * ルームの atom（atoms.ts）とは分け、トップと経路（dom.ts から読む）がルームの atom を読み込まないようにする
 * （atom は作るだけで読み込みに入り、トップの読み込みが重くなる）。
 */
import { atom } from "jotai/vanilla";
import { atomFamily } from "jotai-family";
import { chosenIn } from "./chosen-settings";
import { DEFAULT_SETTINGS } from "../shared/rules";
import type { Settings } from "../shared/rules";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
/** 端末に「動きを減らす」を聞く。事前生成（サーバー）では聞けないので、減らさない。 */
const askReducedMotion = (): boolean => typeof matchMedia === "function" && matchMedia(REDUCED_MOTION).matches;
/**
 * 見張っているあいだの「動きを減らす」。見張り始めたときと、設定を変えたときに端末から入れる。見張る前は null で、そのときは
 * 端末に聞く。見張っていない atom は前に読んだ値を覚えていて（見張るのをやめたあとも）、設定を変えても追いつかないので、
 * ブラウザでは dom.ts が動き出したときから見張り続ける。
 */
const reducedMotionSetting = atom<boolean | null>(null);
reducedMotionSetting.onMount = (set) => {
  if (typeof matchMedia !== "function") return;
  const query = matchMedia(REDUCED_MOTION);
  const follow = () => set(query.matches);
  follow();
  query.addEventListener("change", follow);
  return () => query.removeEventListener("change", follow);
};
/**
 * 端末で「動きを減らす」がオンになっている。演出を出さずに結果だけを見せる。設定を変えたら、読んでいる画面に知らせる。
 * deviceStore に置く。React の外（画面の切り替え、経路の移動、チップの飛び方）は dom.ts の prefersReducedMotion で読む。
 */
export const reducedMotion = atom((get) => get(reducedMotionSetting) ?? askReducedMotion());

/**
 * 画面の中だけで覚える値（部品の中の状態の代わり）。画面が読まなくなったら（閉じたら）`initial` に戻し、開き直したら頭から始める。
 */
function draft<Value>(initial: Value) {
  const value = atom(initial);
  value.onMount = (set) => () => set(initial);
  return value;
}

/** ルームの入口（参加の画面）で打っているニックネーム。入口を離れたら空に戻す。 */
export const joinNickname = draft("");
/** ルームの入口で選んだチームの ID か、どのチームにも入らない印（NO_TEAM）。まだ選んでいなければ null。入口を離れたら戻す。 */
export const joinChoice = draft<string | null>(null);

/**
 * 司会者が曲を選ぶ欄（`kind` は曲名を出すか、次の曲か）で選んでいる曲と、そのときの歌手。歌手を変えたら選びかけの曲は捨てる
 * （曲の ID は歌手ごとに付いている）。欄を閉じたら戻す。
 */
export const songPick = atomFamily((_kind: "showTitle" | "nextSong") =>
  draft<{ artistId: string; songId: string } | null>(null),
);
/**
 * 結果の画面で、コインの雨が終わった曲（そこから受け皿に払い出す）。まだなければ null。結果の画面のまま次の曲の開示を受けたら
 * （つなぎ直したとき）、その曲の雨をまた待つので、曲を覚える。結果の画面を離れたら戻す（次のゲームの同じ番号の曲で待たずに注がない）。
 */
export const rainedRound = draft<number | null>(null);
/** 最終結果の紙吹雪が終わった（そこから受け皿に払い出す）。最終結果の画面を離れたら戻す。 */
export const finaleSettled = draft(false);

/** ゲーム設定の画面（/new）で選んでいる設定。画面を離れたら初めの設定に戻す。 */
export const newRoomSettings = atom<Settings>(DEFAULT_SETTINGS);
/**
 * 動き出す前（事前生成した HTML のうち）に押した札は、ブラウザが札に印を付けるだけで設定には入らない（見た目は初めの札のまま、
 * 印だけが押した札に付く）。画面が動き出して読み始めたときに印を拾い（chosen-settings.ts）、押したのと同じに扱う。
 * 札は描き直すと React が印を設定に戻すので、動き出した描画のあと、ほかの描き直しの前（読み始めたとき）に拾う。
 */
newRoomSettings.onMount = (set) => {
  set((now) => chosenIn(document, now));
  return () => set(DEFAULT_SETTINGS);
};
