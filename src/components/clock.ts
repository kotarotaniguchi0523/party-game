import { useAtomValue } from "jotai/react";
import { useEffect, useState } from "react";
import * as atoms from "../client/atoms";

const now = (offset: number) => Date.now() + offset;

const secondsLeft = (deadline: number, offset: number) => Math.max(0, Math.ceil((deadline - now(offset)) / 1000));

/** 締切時刻までの残り秒（切り上げ）。サーバーの時計とのずれを直して端末の時計で数え、秒が変わったときだけ描き直す。 */
export function useRemaining(deadline: number) {
  const offset = useAtomValue(atoms.clockOffset);
  const [seconds, setSeconds] = useState(() => secondsLeft(deadline, offset));
  useEffect(() => {
    // 同じ値を入れても React は描き直さない
    const id = setInterval(() => setSeconds(secondsLeft(deadline, offset)), 200);
    return () => clearInterval(id);
  }, [deadline, offset]);
  return seconds;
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
