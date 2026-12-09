import { useId } from "react";
import type { JSX } from "react";
import { useAtomValue, useSetAtom } from "jotai/react";
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import type { DialogProps } from "react-aria-components";
import * as atoms from "../client/atoms";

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

/**
 * 大事な操作の確認。指の位置に関係なく目に入るよう画面の真ん中に出し、「はい」と「やめる」を左右に離す。
 * 開いたら「やめる」に置き（Enter や Space の押し間違いで進めない）、問いと説明を読み上げる。
 */
export function ConfirmDialog(): JSX.Element {
  const action = useAtomValue(atoms.confirm);
  const cancel = useSetAtom(atoms.cancelAdmin);
  const admin = useSetAtom(atoms.admin);
  const live = useAtomValue(atoms.live);
  const description = useId();
  return (
    <CenteredDialog
      role="alertdialog"
      aria-describedby={description}
      isOpen={action !== null}
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
    >
      <Heading slot="title">{action && atoms.CONFIRM_QUESTION[action.kind]}</Heading>
      <p id={description}>
        {action && atoms.NO_UNDO.has(action.kind)
          ? "この操作は取り消せません。"
          : "押し間違えたら、司会者モードの「取り消し」で1つ前に戻せます。"}
      </p>
      <div className="confirm-buttons">
        {/* 開いたダイアログの「やめる」へフォーカスを移す（ダイアログを開いたのは本人の操作。押し間違いで進めない） */}
        {/* oxlint-disable-next-line jsx-a11y/no-autofocus */}
        <Button className="button plain" autoFocus onPress={() => cancel()}>
          やめる
        </Button>
        {/* 押すと返事待ちになってダイアログが閉じる。つながっていないあいだも無効にしない（フォーカスが外れる）。押せない
            ことは aria-disabled で知らせ、押しても送らない */}
        <Button
          className="button primary"
          aria-disabled={!live || undefined}
          onPress={() => {
            if (action && live) admin(action);
          }}
        >
          はい
        </Button>
      </div>
    </CenteredDialog>
  );
}
