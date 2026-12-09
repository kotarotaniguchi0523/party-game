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

type SoftButtonProps = Pick<ButtonProps, "className" | "isPending" | "isDisabled"> & {
  /** 押して働くか。false でも無効にはしない。 */
  usable: boolean;
  /** 押せないわけ（読み上げにだけ出す）。 */
  reason?: string;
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
  onPress,
  children,
}: SoftButtonProps): JSX.Element {
  const why = useId();
  return (
    <>
      <Button
        className={className}
        isPending={isPending}
        isDisabled={isDisabled}
        aria-disabled={!usable || undefined}
        aria-describedby={reason === undefined ? undefined : why}
        onPress={() => {
          if (usable) onPress();
        }}
      >
        {children}
      </Button>
      {reason !== undefined && <SpokenReason id={why}>{reason}</SpokenReason>}
    </>
  );
}
