import { useAtomValue } from "jotai/react";
import { useId } from "react";
import * as atoms from "../client/atoms";

/**
 * つながっているか（`live`）と、つながっていないあいだに部品の aria-describedby に渡す、わけの読み上げ（OfflineReason）の id。
 * つながっているあいだは id を undefined にするので、部品には `aria-describedby={offlineReason}` と
 * `<OfflineReason id={offlineReason} />` をそのまま書けばよい。
 */
export function useOffline(): { live: boolean; offlineReason: string | undefined } {
  const live = useAtomValue(atoms.live);
  const id = useId();
  return { live, offlineReason: live ? undefined : id };
}
