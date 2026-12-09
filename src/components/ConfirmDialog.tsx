import { useId, useState } from "react";
import type { JSX, ReactNode } from "react";
import { useAtomValue, useSetAtom } from "jotai/react";
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import type { DialogProps } from "react-aria-components";
import * as atoms from "../client/atoms";
import { SoftButton } from "./SoftButton";

type CenteredDialogProps = Pick<DialogProps, "role" | "children" | "aria-describedby"> & {
  isOpen?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
};

/** 画面の真ん中に出す小さなダイアログ。外をタップすると閉じる。DialogTrigger の中では開け閉めを任せる。 */
export function CenteredDialog({
  role,
  children,
  isOpen,
  onOpenChange,
  "aria-describedby": describedBy,
}: CenteredDialogProps): JSX.Element {
  return (
    <ModalOverlay className="confirm-overlay" isDismissable isOpen={isOpen} onOpenChange={onOpenChange}>
      <Modal className="confirm">
        <Dialog role={role} className="confirm-dialog" aria-describedby={describedBy}>
          {children}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

type AlertProps = {
  isOpen: boolean;
  title: ReactNode;
  description: ReactNode;
  /** 進めるボタンの文字（「はい」「代わる」）。 */
  confirm: string;
  onConfirm: () => void;
  onCancel: () => void;
};

/**
 * 進めるかを確かめるダイアログ。指の位置に関係なく目に入るよう画面の真ん中に出し、進めるボタンと「やめる」を左右に離す。
 * 開いたら「やめる」に置き（開いたのは本人の操作。Enter や Space の押し間違いで進めない）、問いと説明を読み上げる。
 * つながっていないあいだは送れない（ためずに捨てる）ので、進めるボタンは押しても送らない（SoftButton）。
 */
export function ConfirmAlert({ isOpen, title, description, confirm, onConfirm, onCancel }: AlertProps): JSX.Element {
  const live = useAtomValue(atoms.live);
  const describedBy = useId();
  return (
    <CenteredDialog
      role="alertdialog"
      aria-describedby={describedBy}
      isOpen={isOpen}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <Heading slot="title">{title}</Heading>
      <p id={describedBy}>{description}</p>
      <div className="confirm-buttons">
        {/* 取り消せない操作の確認なので、開いたら安全な「やめる」にフォーカスを置く（Enter で実行させない）。そのため autofocus を使う */}
        {/* oxlint-disable-next-line jsx-a11y/no-autofocus */}
        <Button className="button plain" autoFocus onPress={() => onCancel()}>
          やめる
        </Button>
        <SoftButton className="button primary" usable offline={!live} onPress={onConfirm}>
          {confirm}
        </SoftButton>
      </div>
    </CenteredDialog>
  );
}

/** 大事な司会の操作の確認。押すと返事待ちになってダイアログが閉じる。 */
export function ConfirmDialog(): JSX.Element {
  const action = useAtomValue(atoms.confirm);
  const cancel = useSetAtom(atoms.cancelAdmin);
  const admin = useSetAtom(atoms.admin);
  // 閉じる動きのあいだも、聞いていた操作の問いと説明を出したままにする（取り消せない操作が、取り消せる説明に変わらない）
  const [shown, setShown] = useState(action);
  if (action !== null && action !== shown) setShown(action);
  return (
    <ConfirmAlert
      isOpen={action !== null}
      title={shown && atoms.CONFIRM_QUESTION[shown.kind]}
      description={
        shown && atoms.NO_UNDO.has(shown.kind)
          ? "この操作は取り消せません。"
          : "押し間違えたら、司会者モードの「取り消し」で1つ前に戻せます。"
      }
      confirm="はい"
      onConfirm={() => {
        if (action) admin(action);
      }}
      onCancel={cancel}
    />
  );
}
