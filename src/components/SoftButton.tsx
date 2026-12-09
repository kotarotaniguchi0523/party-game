import { useId } from "react";
import type { JSX, ReactNode } from "react";
import { Button } from "react-aria-components";
import type { ButtonProps } from "react-aria-components";

/** 見た目は薄さで分かるので、押せないわけは読み上げにだけ出す（hidden でも説明には使われる）。`id` を aria-describedby につなぐ。 */
export function SpokenReason({ id, children }: { id: string; children: ReactNode }): JSX.Element {
  return (
    <span id={id} hidden>
      {children}
    </span>
  );
}

/** つながっていないので、押しても送れないわけ。 */
const OFFLINE = "つながっていないので、いまは送れません";

/** つながっていないので押しても送れないわけ（読み上げにだけ出す）。`id` が undefined（つながっている）なら何も出さない。 */
export function OfflineReason({ id }: { id: string | undefined }): JSX.Element | null {
  return id === undefined ? null : <SpokenReason id={id}>{OFFLINE}</SpokenReason>;
}

type SoftButtonProps = Pick<ButtonProps, "className" | "isPending" | "isDisabled"> & {
  /** 押して働くか（既定は働く）。false でも無効にはしない。 */
  usable?: boolean;
  /** 押せないわけ（読み上げにだけ出す）。あれば押しても働かない。 */
  reason?: string;
  /** つながっていない（押しても送れない。つながっていないことを、ほかのわけと一緒に読み上げる）。 */
  offline?: boolean;
  onPress: () => void;
  children: ReactNode;
};

/**
 * 押せないときも無効にしないボタン。押したボタンが押した結果（返事待ち、上限）やつながっていないことで無効になると
 * フォーカスが外れるので、押せないことは aria-disabled で知らせ、押しても何もしない。
 */
export function SoftButton({
  className,
  isPending,
  isDisabled,
  usable = true,
  reason,
  offline = false,
  onPress,
  children,
}: SoftButtonProps): JSX.Element {
  const why = useId();
  // つながっていないことと、ほかのわけ（曲を選んでいない、など）の両方があれば、両方を読み上げる
  const reasons = [offline ? OFFLINE : undefined, reason].filter((text) => text !== undefined);
  const pressable = usable && reasons.length === 0;
  return (
    <>
      <Button
        className={className}
        isPending={isPending}
        isDisabled={isDisabled}
        aria-disabled={!pressable || undefined}
        aria-describedby={reasons.length > 0 ? why : undefined}
        onPress={() => {
          if (pressable) onPress();
        }}
      >
        {children}
      </Button>
      {reasons.length > 0 && <SpokenReason id={why}>{reasons.join("。")}</SpokenReason>}
    </>
  );
}
