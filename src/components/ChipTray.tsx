import { useAtomValue, useSetAtom } from "jotai/react";
import { useId } from "react";
import type { JSX } from "react";
import {
  Button,
  Dialog,
  DialogTrigger,
  Heading,
  Modal,
  ModalOverlay,
  ToggleButton,
  ToggleButtonGroup,
} from "react-aria-components";
import * as atoms from "../client/atoms";

import { SoftButton, SpokenReason } from "./SoftButton";
import { CHIPS } from "../shared/rules";
import { formatCoins } from "./team";

export function ChipTray({ undoable }: { undoable: boolean }): JSX.Element {
  const selected = useAtomValue(atoms.selectedChip);
  const select = useSetAtom(atoms.selectedChip);
  const spendable = useAtomValue(atoms.spendable);
  const stake = useAtomValue(atoms.myStake);
  const lastChip = useAtomValue(atoms.lastChip);
  const personal = useAtomValue(atoms.personalStake);
  const board = useAtomValue(atoms.board);
  const sending = useAtomValue(atoms.placingChip);
  const target = sending ?? lastChip;
  const word = board.find((each) => each.id === target?.wordId);
  const undo = useSetAtom(atoms.undoLast);
  const teamless = useAtomValue(atoms.teamless);
  // チップの並びの説明（賭けられないわけか、手持ち）と、手持ちより大きくて使えないチップのわけ。読み上げにつなぐ
  const info = useId();
  const short = useId();
  return (
    <footer className="tray">
      {teamless ? (
        <p className="tray-info" id={info}>
          チーム未所属のため賭けられません
        </p>
      ) : (
        <div className="tray-info bet-summary" id={info}>
          <BetDetails undoable={undoable} />
          <span>
            自分 <strong>{formatCoins(personal)}</strong>
          </span>
          <span>
            チームBET <strong>{formatCoins(stake)}</strong>
          </span>
          <span>
            共有残高<strong>{formatCoins(spendable)}</strong>
          </span>
        </div>
      )}
      <div className="tray-row">
        <ToggleButtonGroup
          className="chips"
          aria-label="チップ"
          // 使えないチップはキーボードで止まらない（無効）ので、使えないわけは並びの説明にも足す
          aria-describedby={!teamless && CHIPS.some((amount) => amount > spendable) ? `${info} ${short}` : info}
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[selected]}
          onSelectionChange={(keys) => {
            const chip = CHIPS.find((each) => keys.has(each));
            if (chip) select(chip);
          }}
        >
          {CHIPS.map((amount) => {
            const over = amount > spendable;
            return (
              <ToggleButton
                key={amount}
                id={amount}
                className={`chip chip-face chip-${amount}`}
                isDisabled={teamless || over}
                aria-describedby={!teamless && over ? short : undefined}
              >
                {amount}
              </ToggleButton>
            );
          })}
        </ToggleButtonGroup>
        <SpokenReason id={short}>手持ちコインが足りません</SpokenReason>
        {/* 最後の1枚を外すと外すチップがなくなる。そこで無効にするとフォーカスが外れるので、押せないことだけ知らせる */}
        <SoftButton
          className="undo"
          isDisabled={!undoable}
          usable={lastChip !== null}
          onPress={() => {
            if (lastChip) undo(lastChip.opId);
          }}
        >
          {target ? `${word?.text} ${target.amount}枚${sending ? " 送信中…" : "を戻す"}` : "戻すチップなし"}
        </SoftButton>
      </div>
    </footer>
  );
}

function BetDetails({ undoable }: { undoable: boolean }) {
  const rows = useAtomValue(atoms.betRows);
  const members = useAtomValue(atoms.members);
  const words = useAtomValue(atoms.board);
  const undo = useSetAtom(atoms.undoChip);
  return (
    <DialogTrigger>
      <Button className="bet-details">明細</Button>
      <ModalOverlay className="sheet-overlay" isDismissable>
        <Modal className="sheet">
          <Dialog className="sheet-dialog" aria-label="チームのBET明細">
            <div className="sheet-head">
              <Heading slot="title">チームのBET明細</Heading>
              <Button slot="close" className="button ghost small">
                閉じる
              </Button>
            </div>
            <p className="sheet-note">
              {undoable ? "自分が置いたチップだけ、1枚ずつ戻せます。" : "現在はチップを戻せません。"}
            </p>
            {rows.length === 0 && <p>まだBETはありません</p>}
            <ul className="bet-rows">
              {rows.toReversed().map((row) => {
                const word = words.find((each) => each.id === row.wordId)?.text;
                return (
                  <li key={row.opId}>
                    <span>{row.mine ? "自分" : members?.find((each) => each.id === row.memberId)?.nickname}</span>
                    <strong>
                      {word} {formatCoins(row.amount)}枚
                    </strong>
                    {row.status ? (
                      <span role="status">{row.status}</span>
                    ) : (
                      row.mine &&
                      undoable && (
                        <Button
                          className="button plain small"
                          aria-label={`${word} ${row.amount}枚を戻す`}
                          onPress={() => {
                            undo(row.opId);
                          }}
                        >
                          戻す
                        </Button>
                      )
                    )}
                  </li>
                );
              })}
            </ul>
          </Dialog>
        </Modal>
      </ModalOverlay>
    </DialogTrigger>
  );
}
