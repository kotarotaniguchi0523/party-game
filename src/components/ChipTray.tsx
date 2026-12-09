import { useAtomValue, useSetAtom } from "jotai/react";
import { useId } from "react";
import type { JSX } from "react";
import { Button, ToggleButton, ToggleButtonGroup } from "react-aria-components";
import * as atoms from "../client/atoms";
import { flyBack } from "../client/effects/flight";
import { CHIPS } from "../shared/rules";
import { formatCoins } from "./team";

/** 画面の下（親指の届くところ）。チップの選択、取り消し、このラウンドで賭けた額。 */
export function ChipTray({ undoable }: { undoable: boolean }): JSX.Element {
  const selected = useAtomValue(atoms.selectedChip);
  const select = useSetAtom(atoms.selectedChip);
  const spendable = useAtomValue(atoms.spendable);
  const stake = useAtomValue(atoms.myStake);
  const lastChip = useAtomValue(atoms.lastChip);
  const undo = useSetAtom(atoms.undoLast);
  const teamless = useAtomValue(atoms.teamless);
  // チップの並びの説明（賭けられないわけか、手持ち）と、手持ちより大きくて使えないチップのわけ。読み上げにつなぐ
  const info = useId();
  const short = useId();
  return (
    <footer className="tray">
      {/* チームのない人（司会だけ）には賭けた額も手持ちもないので、代わりに賭けられないわけを出す */}
      {teamless ? (
        <p className="tray-info" id={info}>
          チームに入っていないので、賭けはできません
        </p>
      ) : (
        <p className="tray-info" id={info}>
          <span>
            このラウンドで賭けた額 <strong>{formatCoins(stake)}</strong>
          </span>
          <span>
            手持ち <strong>{formatCoins(spendable)}</strong>
          </span>
        </p>
      )}
      <div className="tray-row">
        <ToggleButtonGroup
          className="chips"
          aria-label="チップ"
          aria-describedby={info}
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
              isDisabled={teamless || amount > spendable}
              aria-describedby={!teamless && amount > spendable ? short : undefined}
            >
              {amount}
            </ToggleButton>
          ))}
        </ToggleButtonGroup>
        {/* 見た目はチップの薄さで分かるので、わけは読み上げにだけ出す（hidden でも説明には使われる） */}
        <span id={short} hidden>
          手持ちが足りません
        </span>
        {/* 最後の1枚を外すと外すチップがなくなる。そこで無効にするとフォーカスが外れるので、aria-disabled で知らせる
            （押しても undoLast が何もしない） */}
        <Button
          className="undo"
          isDisabled={!undoable}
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
