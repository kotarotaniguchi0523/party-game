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

type SoftButtonProps = Pick<ButtonProps, "className" | "isPending" | "isDisabled"> & {
  /** 押して働くか。false でも無効にはしない。 */
  usable: boolean;
  /** 押せないわけ（読み上げにだけ出す）。 */
  reason?: string;
  /** つながっていない（押しても送れない。わけがなければ、つながっていないことを読み上げる）。 */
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
  usable,
  reason,
  offline = false,
  onPress,
  children,
}: SoftButtonProps): JSX.Element {
  const why = useId();
  const pressable = usable && !offline;
  const spoken = reason ?? (offline ? OFFLINE : undefined);
  return (
    <>
      <Button
        className={className}
        isPending={isPending}
        isDisabled={isDisabled}
        aria-disabled={!pressable || undefined}
        aria-describedby={spoken === undefined ? undefined : why}
        onPress={() => {
          if (pressable) onPress();
        }}
      >
        {children}
      </Button>
      {spoken !== undefined && <SpokenReason id={why}>{spoken}</SpokenReason>}
    </>
  );
}
