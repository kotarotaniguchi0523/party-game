import { useAtomValue, useSetAtom } from "jotai/react";
import { Button, Dialog, Heading, Modal, ModalOverlay, type DialogProps } from "react-aria-components";
import * as atoms from "../client/atoms";

type CenteredDialogProps = Pick<DialogProps, "role" | "children"> & {
  isOpen?: boolean;
  onOpenChange?: (isOpen: boolean) => void;
};

/** 画面の真ん中に出す小さなダイアログ。外をタップすると閉じる。DialogTrigger の中では開け閉めを任せる。 */
export function CenteredDialog({ role, children, isOpen, onOpenChange }: CenteredDialogProps) {
  return (
    <ModalOverlay className="confirm-overlay" isDismissable isOpen={isOpen} onOpenChange={onOpenChange}>
      <Modal className="confirm">
        <Dialog role={role} className="confirm-dialog">
          {children}
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}

/** 大事な操作の確認。指の位置に関係なく目に入るよう画面の真ん中に出し、「はい」と「やめる」を左右に離す。 */
export function ConfirmDialog() {
  const action = useAtomValue(atoms.confirm);
  const setConfirm = useSetAtom(atoms.confirm);
  const admin = useSetAtom(atoms.admin);
  const busy = useAtomValue(atoms.adminBusy);
  const live = useAtomValue(atoms.connection) === "live";
  return (
    <CenteredDialog
      role="alertdialog"
      isOpen={action !== null}
      onOpenChange={(open) => {
        if (!open) setConfirm(null);
      }}
    >
      <Heading slot="title">{action && atoms.CONFIRM_QUESTION[action.kind]}</Heading>
      <p>
        {action?.kind === "playAgain" || action?.kind === "close"
          ? "この操作は取り消せません。"
          : "押し間違えたら、司会者モードの「取り消し」で1つ前に戻せます。"}
      </p>
      <div className="confirm-buttons">
        <Button className="button plain" onPress={() => setConfirm(null)}>
          やめる
        </Button>
        <Button className="button primary" isDisabled={busy || !live} onPress={() => action && admin(action)}>
          はい
        </Button>
      </div>
    </CenteredDialog>
  );
}
