import type { JSX } from "react";
import { Label, Radio, RadioGroup } from "react-aria-components";
import { BET_SECONDS, INITIAL_COINS, optionOf, SONG_COUNTS } from "../shared/rules";
import type { Settings } from "../shared/rules";

type Props = {
  value: Settings;
  onChange: (change: Partial<Settings>) => void;
  isDisabled?: boolean;
  /** 選べないが、フォーカスは残す（つながっていないあいだ）。わけは `aria-describedby` で読み上げる。 */
  isReadOnly?: boolean;
  "aria-describedby"?: string;
};

/**
 * ゲーム設定の3つ（初期コイン、曲数、制限時間）。変えた項目だけを知らせる。S2 と、ロビーの司会者モードで使う。
 * 札（radio）の name は項目の名前にする（動き出す前に押した札を chosen-settings.ts の chosenIn で読む）。
 */
export function SettingsFields({
  value,
  onChange,
  isDisabled,
  isReadOnly,
  "aria-describedby": describedBy,
}: Props): JSX.Element {
  return (
    <div className="settings">
      <Choice
        label="初期コイン"
        unit="枚"
        name="initialCoins"
        options={INITIAL_COINS}
        value={value.initialCoins}
        isDisabled={isDisabled}
        isReadOnly={isReadOnly}
        describedBy={describedBy}
        onChange={(initialCoins) => onChange({ initialCoins })}
      />
      <Choice
        label="曲数"
        unit="曲"
        name="songCount"
        options={SONG_COUNTS}
        value={value.songCount}
        isDisabled={isDisabled}
        isReadOnly={isReadOnly}
        describedBy={describedBy}
        onChange={(songCount) => onChange({ songCount })}
      />
      <Choice
        label="制限時間"
        unit="秒"
        name="betSeconds"
        options={BET_SECONDS}
        value={value.betSeconds}
        isDisabled={isDisabled}
        isReadOnly={isReadOnly}
        describedBy={describedBy}
        onChange={(betSeconds) => onChange({ betSeconds })}
      />
    </div>
  );
}

type ChoiceProps<T extends number> = {
  label: string;
  name: keyof Settings;
  unit: string;
  options: readonly T[];
  value: T;
  isDisabled?: boolean;
  isReadOnly?: boolean;
  describedBy?: string;
  onChange: (value: T) => void;
};

function Choice<T extends number>({
  label,
  name,
  unit,
  options,
  value,
  isDisabled,
  isReadOnly,
  describedBy,
  onChange,
}: ChoiceProps<T>) {
  return (
    <RadioGroup
      className="choice"
      name={name}
      orientation="horizontal"
      value={String(value)}
      isDisabled={isDisabled}
      isReadOnly={isReadOnly}
      aria-describedby={describedBy}
      onChange={(picked) => {
        const option = optionOf(options, picked);
        if (option !== undefined) onChange(option);
      }}
    >
      <Label className="choice-label">{label}</Label>
      <div className="segments">
        {options.map((option) => (
          <Radio key={option} value={String(option)} className="segment">
            {option.toLocaleString()}
            {unit}
          </Radio>
        ))}
      </div>
    </RadioGroup>
  );
}
