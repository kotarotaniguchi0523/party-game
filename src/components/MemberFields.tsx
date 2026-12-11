import type { JSX, ReactNode } from "react";
import { Input, Label, Radio, TextField } from "react-aria-components";
import { NICKNAME_MAX } from "../shared/rules";
import { NICKNAME_FIELD, NO_TEAM, teamStyle } from "./team";

/** ニックネームの入力欄。参加するときとロビーで変えるときに使う。前後の空白はサーバーの検査で落とす。 */
export function NicknameField({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}): JSX.Element {
  return (
    <TextField
      className="field"
      name={NICKNAME_FIELD}
      value={value}
      onChange={onChange}
      maxLength={NICKNAME_MAX}
      isRequired
    >
      <Label>ニックネーム（{NICKNAME_MAX}文字まで）</Label>
      <Input autoComplete="nickname" placeholder={placeholder} />
    </TextField>
  );
}

/** チームを選ぶ1つ。`color` はチームの並び順（チームの色を決める）。 */
export function TeamRadio({
  team,
  color,
  children,
}: {
  team: { id: string; name: string };
  color: number;
  children?: ReactNode;
}): JSX.Element {
  return (
    <Radio value={team.id} className="pick team-pick" style={teamStyle(color)}>
      {team.name}
      {children}
    </Radio>
  );
}

/** どのチームにも入らない（司会だけをする）を選ぶ1つ。チームの選択肢の最後に置く。 */
export function NoTeamRadio(): JSX.Element {
  return (
    <Radio value={NO_TEAM} className="pick">
      チームに入らない（司会専用）
    </Radio>
  );
}
