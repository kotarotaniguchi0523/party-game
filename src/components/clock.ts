import { useAtomValue } from "jotai/react";
import { useEffect, useState } from "react";
import * as atoms from "../client/atoms";

const now = (offset: number) => Date.now() + offset;

/** 締切時刻までの残りミリ秒。サーバーの時計とのずれを直して、端末の時計で数える。 */
export function useRemaining(deadline: number) {
  const offset = useAtomValue(atoms.clockOffset);
  const [time, setTime] = useState(() => now(offset));
  useEffect(() => {
    const id = setInterval(() => setTime(now(offset)), 200);
    return () => clearInterval(id);
  }, [offset]);
  return Math.max(0, deadline - time);
}

/** 締切時刻を過ぎたら true。毎秒は描き直さず、過ぎたときに1回だけ変わる。 */
export function useTimeUp(deadline: number | null) {
  const offset = useAtomValue(atoms.clockOffset);
  const [upFor, setUpFor] = useState<number | null>(null);
  useEffect(() => {
    if (deadline === null) return;
    const id = setTimeout(() => setUpFor(deadline), Math.max(0, deadline - now(offset)));
    return () => clearTimeout(id);
  }, [deadline, offset]);
  return deadline !== null && upFor === deadline;
}
