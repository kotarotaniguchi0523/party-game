/**
 * 画面の部品が使うフック。
 */
import { useAtomValue } from "jotai/react";
import { useEffect, useId } from "react";
import * as atoms from "./device-atoms";
import { reportProblem } from "./reporter";
import { deviceStore } from "./store";

/**
 * 端末で「動きを減らす」がオンになっている（atoms.reducedMotion）。端末の設定は deviceStore にあるので、
 * ルームの中（ルームの store の下）でも deviceStore から読む。設定を変えたら描き直す。
 */
export const useReducedMotion = (): boolean => useAtomValue(atoms.reducedMotion, { store: deviceStore });

/**
 * つながっていないあいだに部品の aria-describedby に渡す、わけの読み上げ（OfflineReason）の id。`live`（ルームの atoms.live）のあいだは
 * undefined にするので、部品には `aria-describedby={offlineReason}` と `<OfflineReason id={offlineReason} />` をそのまま書けばよい。
 * ルームの atom はトップで読み込まないよう、ここでは読まずに受け取る。
 */
export function useOfflineReason(live: boolean): string | undefined {
  const id = useId();
  return live ? undefined : id;
}

/**
 * 経路の「画面を表示できませんでした」の画面に出た例外を、1 回だけ知らせる。ふつうは React の onCaughtError（src/client.tsx）が
 * 先に同じ例外を `route` で知らせていて、ここから知らせても送り手（report.ts）は同じオブジェクトを数えない。onCaughtError を
 * 通らずにこの画面になったときの備え。
 */
export function useReportedError(error: unknown): void {
  useEffect(() => {
    reportProblem({ kind: "route", error });
  }, [error]);
}
