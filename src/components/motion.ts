import { useAtomValue } from "jotai/react";
import { getDefaultStore } from "jotai/vanilla";
import * as atoms from "../client/device-atoms";

/**
 * 端末で「動きを減らす」がオンになっている（atoms.reducedMotion）。端末の設定は Jotai の既定の store にあるので、
 * ルームの中（ルームの store の Provider の下）でも既定の store から読む。設定を変えたら描き直す。
 */
export const useReducedMotion = (): boolean => useAtomValue(atoms.reducedMotion, { store: getDefaultStore() });
