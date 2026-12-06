import { useAtomValue, useSetAtom } from "jotai/react";
import { useEffect } from "react";
import type { JSX } from "react";
import { Button, ToggleButton, ToggleButtonGroup } from "react-aria-components";
import * as atoms from "../client/atoms";
import { flyBack } from "../client/effects/flight";
import { CHIPS } from "../shared/rules";
import { formatCoins } from "./team";

/** 画面の下（親指の届くところ）。チップの選択、取り消し、このラウンドで賭けた額。 */
export function ChipTray({ live }: { live: boolean }): JSX.Element {
  const selected = useAtomValue(atoms.selectedChip);
  const select = useSetAtom(atoms.selectedChip);
  const spendable = useAtomValue(atoms.spendable);
  const stake = useAtomValue(atoms.myStake);
  const lastChip = useAtomValue(atoms.lastChip);
  const undo = useSetAtom(atoms.undoLast);
  const returned = useAtomValue(atoms.returned);
  const clearReturned = useSetAtom(atoms.returned);
  // 却下されたチップと、つなぎ直しで届いていなかったチップは、カードから手元へ飛ばして戻す。
  // 1回だけの知らせなので、飛ばしたら空にする（描き直しや、次の曲で出し直したときに繰り返さない）
  useEffect(() => {
    if (returned.length === 0) return;
    for (const chip of returned) flyBack(chip);
    clearReturned([]);
  }, [returned, clearReturned]);
  return (
    <footer className="tray">
      <p className="tray-info">
        <span>
          このラウンドで賭けた額 <strong>{formatCoins(stake)}</strong>
        </span>
        <span>
          手持ち <strong>{formatCoins(spendable)}</strong>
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
        {/* 最後の1枚を外すと外すチップがなくなる。そこで無効にするとフォーカスが外れるので、aria-disabled で知らせる
            （押しても undoLast が何もしない） */}
        <Button
          className="undo"
          isDisabled={!live}
          aria-disabled={!lastChip || undefined}
          onPress={() => {
            // 締切を過ぎたなどで外せなかったときは、飛ばさない
            const undone = undo();
            if (undone) flyBack(undone);
          }}
        >
          取り消し
        </Button>
      </div>
    </footer>
  );
}
