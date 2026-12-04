import { useAtomValue, useSetAtom } from "jotai/react";
import { Button, Dialog, Heading, Modal, ModalOverlay } from "react-aria-components";
import * as atoms from "../client/atoms";
import type { AdminAction } from "../shared/protocol";

const QUESTION: Partial<Record<AdminAction["kind"], string>> = {
  reveal: "答えを開示しますか？",
  final: "最終結果へ進みますか？",
  end: "ゲームを終了して、最終結果を出しますか？",
};

/** 大事な操作の確認。指の位置に関係なく目に入るよう画面の真ん中に出し、「はい」と「やめる」を左右に離す。 */
export function ConfirmDialog() {
  const action = useAtomValue(atoms.confirm);
  const setConfirm = useSetAtom(atoms.confirm);
  const admin = useSetAtom(atoms.admin);
  const busy = useAtomValue(atoms.adminBusy);
  return (
    <ModalOverlay
      className="confirm-overlay"
      isOpen={action !== null}
      isDismissable
      onOpenChange={(open) => {
        if (!open) setConfirm(null);
      }}
    >
      <Modal className="confirm">
        <Dialog role="alertdialog" className="confirm-dialog">
          <Heading slot="title">{action && QUESTION[action.kind]}</Heading>
          <p>押し間違えたら、司会者モードの「取り消し」で1つ前に戻せます。</p>
          <div className="confirm-buttons">
            <Button className="button plain" onPress={() => setConfirm(null)}>
              やめる
            </Button>
            <Button className="button primary" isDisabled={busy} onPress={() => action && admin(action)}>
              はい
            </Button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
