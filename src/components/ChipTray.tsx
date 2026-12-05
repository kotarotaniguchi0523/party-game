import { useAtomValue, useSetAtom } from "jotai/react";
import { useEffect } from "react";
import { Button, ToggleButton, ToggleButtonGroup } from "react-aria-components";
import * as atoms from "../client/atoms";
import { flyBack } from "../client/effects/flight";
import { CHIPS } from "../shared/rules";

/** 画面の下（親指の届くところ）。チップの選択、取り消し、このラウンドで賭けた額。 */
export function ChipTray({ live }: { live: boolean }) {
  const selected = useAtomValue(atoms.selectedChip);
  const select = useSetAtom(atoms.selectedChip);
  const spendable = useAtomValue(atoms.spendable);
  const stake = useAtomValue(atoms.myStake);
  const lastChip = useAtomValue(atoms.lastChip);
  const undo = useSetAtom(atoms.undoLast);
  const returned = useAtomValue(atoms.returned);
  const teamId = useAtomValue(atoms.me)?.teamId;
  // 却下されたチップと、つなぎ直しで届いていなかったチップは、カードから手元へ飛ばして戻す
  useEffect(() => {
    if (returned && teamId) for (const chip of returned.chips) flyBack({ ...chip, teamId });
  }, [returned, teamId]);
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
            flyBack(lastChip);
            undo();
          }}
        >
          取り消し
        </Button>
      </div>
    </footer>
  );
}
