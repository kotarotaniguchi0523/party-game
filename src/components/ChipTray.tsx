import { useAtomValue, useSetAtom } from "jotai/react";
import { Button, ToggleButton, ToggleButtonGroup } from "react-aria-components";
import * as atoms from "../client/atoms";
import { flyChip } from "../client/effects/flight";
import { playChip } from "../client/effects/sound";
import { CHIPS } from "../shared/rules";

/** 画面の下（親指の届くところ）。チップの選択、取り消し、このラウンドで賭けた額。 */
export function ChipTray({ live }: { live: boolean }) {
  const selected = useAtomValue(atoms.selectedChip);
  const select = useSetAtom(atoms.selectedChip);
  const spendable = useAtomValue(atoms.spendable);
  const stake = useAtomValue(atoms.myStake);
  const lastChip = useAtomValue(atoms.lastChip);
  const undo = useSetAtom(atoms.undoLast);
  return (
    <footer className="tray">
      <p className="tray-info">
        <span>
          このラウンドで賭けた額 <strong>{stake.toLocaleString()}</strong>
        </span>
        <span>
          手持ち <strong>{spendable.toLocaleString()}</strong>
        </span>
      </p>
      <div className="tray-row">
        <ToggleButtonGroup
          className="chips"
          aria-label="チップ"
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={[selected]}
          onSelectionChange={(keys) => {
            const chip = CHIPS.find((each) => keys.has(each));
            if (chip) select(chip);
          }}
        >
          {CHIPS.map((amount) => (
            <ToggleButton
              key={amount}
              id={amount}
              className={`chip chip-face chip-${amount}`}
              isDisabled={amount > spendable}
            >
              {amount}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        <Button
          className="undo"
          isDisabled={!live || !lastChip}
          onPress={() => {
            if (!lastChip) return;
            const pile = document.querySelector(`[data-word="${lastChip.wordId}"] .pile`);
            const hand = document.querySelector(".chip[data-selected]");
            if (pile && hand) flyChip(pile, hand, `chip-face chip-${lastChip.amount}`);
            undo();
            playChip(0.4);
          }}
        >
          取り消し
        </Button>
      </div>
    </footer>
  );
}
