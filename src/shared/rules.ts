import * as v from "valibot";

export const CHIPS = [10, 50, 100, 500] as const;
export const INITIAL_COINS = [500, 1000, 1500] as const;
export const SONG_COUNTS = [3, 5, 10, 15] as const;
export const BET_SECONDS = [15, 20, 30, 45] as const;

/** 締切時刻のあとも、サーバーがこの時間だけ賭けを受け付ける（画面には出さない）。 */
export const GRACE_MS = 3000;
/** 締め切るまで、見出しで曲名の代わりに出す。 */
export const TITLE_LATER = "曲名はBET締め切り後に公開";
/** カードは歌われる2秒前から6秒光る（未決事項36）。 */
export const GLOW_LEAD_MS = 2000;
export const GLOW_MS = 6000;
export const MANUAL_GLOW_LIMIT = 50;
export const SYNC_STEPS = [-5000, -1000, 1000, 5000] as const;

/** 残高が 0 のチームに、次の曲名を出すときに配る額。 */
export const RESCUE_COINS = 100;
export const DEFAULT_TEAM_COUNT = 3;
/** ロビーで司会者が増やせる上限と、減らせる下限。 */
export const MAX_TEAMS = 5;
export const MIN_TEAMS = 2;
export const DEMO_COINS = 1000;
export const NICKNAME_MAX = 12;
/** 1つのルームに入れる人数。 */
export const MAX_MEMBERS = 100;

export const ChipSchema = v.picklist(CHIPS);
export type Chip = v.InferOutput<typeof ChipSchema>;

export const SettingsSchema = v.object({
  initialCoins: v.picklist(INITIAL_COINS),
  songCount: v.picklist(SONG_COUNTS),
  betSeconds: v.picklist(BET_SECONDS),
});
export type Settings = v.InferOutput<typeof SettingsSchema>;

export const DEFAULT_SETTINGS: Settings = { initialCoins: 1000, songCount: 3, betSeconds: 30 };

/** 設定の札の値（文字）に当たる選択肢（INITIAL_COINS などのうち）。選べない値なら undefined。 */
export const optionOf = <T extends number>(options: readonly T[], value: string | undefined): T | undefined =>
  options.find((option) => String(option) === value);

/** 開示した曲数が、設定の曲数に達していない。 */
export const songsLeft = (played: number, settings: Settings): boolean => played < settings.songCount;

export const NicknameSchema = v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(NICKNAME_MAX));
export const RoomCodeSchema = v.pipe(v.string(), v.regex(/^\d{4}$/u));

/** チームとメンバーのうち、チームの決まりで見るところ。`teamId` が null のメンバーはどのチームにも入っていない。 */
type Roster = { teams: readonly { id: string }[]; members: readonly { teamId: string | null }[] };
/**
 * 最後のチームを外せない訳。下限の数しかない（"fewest"）か、最後のチームに人がいる（"occupied"。入っている人のチームは
 * 勝手に変えない）。外せれば null。
 */
export function removeTeamBlock({ teams, members }: Roster): "fewest" | "occupied" | null {
  if (teams.length <= MIN_TEAMS) return "fewest";
  return members.some((member) => member.teamId === teams.at(-1)!.id) ? "occupied" : null;
}
/** 最後のチームを外せる（外せない訳がない）。 */
export const canRemoveLastTeam = (roster: Roster): boolean => removeTeamBlock(roster) === null;
/** チームに入っているメンバーがいる。いなければゲームを始めない（司会だけの人では遊べない）。 */
export const hasPlayers = (members: Roster["members"]): boolean => members.some((member) => member.teamId !== null);
