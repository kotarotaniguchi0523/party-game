import { useAtomValue } from "jotai/react";
import { useEffect, useState } from "react";
import * as atoms from "../client/atoms";

/** 締切時刻を過ぎたら true。毎秒は描き直さず、過ぎたときに1回だけ変わる。 */
export function useTimeUp(deadline: number | null): boolean {
  const offset = useAtomValue(atoms.clockOffset);
  const [upFor, setUpFor] = useState<number | null>(null);
  useEffect(() => {
    if (deadline === null) return;
    const id = setTimeout(() => setUpFor(deadline), Math.max(0, deadline - atoms.serverNow(offset)));
    return () => clearTimeout(id);
  }, [deadline, offset]);
  return deadline !== null && upFor === deadline;
}
