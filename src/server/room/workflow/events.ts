/**
 * 台帳（domain/ledger.ts）と機械のつなぎ。台帳の計算が返す「断る理由」を、機械の `reject` の形にする。
 * 本番とデモの機械で共通。demo-machine.ts は読み込んだときに機械を作るので、機械を進める drive.ts とは別のファイルに置く。
 */
import { types } from "xstate";
import type { BetRefusal, Ledger } from "../domain/ledger";

/** 本番とデモの機械の `schemas.rejections`。 */
export const betRejections = {
  invalid: types<undefined>(),
  insufficient: types<undefined>(),
  notYours: types<undefined>(),
} satisfies Record<BetRefusal, unknown>;

/** 台帳を次の context にするか、理由を付けて断る。本番とデモの機械の bet.place と bet.undo で使う。 */
export const ledgerOr = <R>(
  next: Partial<Ledger> | BetRefusal,
  reject: (rejections: [{ type: BetRefusal }]) => R,
): R | { context: Partial<Ledger> } => (typeof next === "string" ? reject([{ type: next }]) : { context: next });
