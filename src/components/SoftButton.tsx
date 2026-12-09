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

/** つながっていないので、押しても送れないわけ（読み上げにだけ出す）。 */
export function OfflineReason({ id }: { id: string }): JSX.Element {
  return <SpokenReason id={id}>つながっていないので、いまは送れません</SpokenReason>;
}

type SoftButtonProps = Pick<ButtonProps, "className" | "isPending" | "isDisabled"> & {
  /** 押して働くか。false でも無効にはしない。 */
  usable: boolean;
  /** 押せないわけ（読み上げにだけ出す）。 */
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
  usable,
  reason,
  offline = false,
  onPress,
  children,
}: SoftButtonProps): JSX.Element {
  const why = useId();
  const offlineWhy = useId();
  const pressable = usable && !offline;
  // つながっていないことと、ほかのわけ（曲を選んでいない、など）の両方があれば、両方を読み上げる
  const described = [offline ? offlineWhy : null, reason === undefined ? null : why].filter((id) => id !== null);
  return (
    <>
      <Button
        className={className}
        isPending={isPending}
        isDisabled={isDisabled}
        aria-disabled={!pressable || undefined}
        aria-describedby={described.length > 0 ? described.join(" ") : undefined}
        onPress={() => {
          if (pressable) onPress();
        }}
      >
        {children}
      </Button>
      {offline && <OfflineReason id={offlineWhy} />}
      {reason !== undefined && <SpokenReason id={why}>{reason}</SpokenReason>}
    </>
  );
}
