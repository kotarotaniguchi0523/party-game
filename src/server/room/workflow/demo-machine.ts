import * as v from "valibot";
import { createMachine, types } from "xstate";
import { DEMO_DATASET, DEMO_SONG } from "../../../shared/demo";
import { boardOf } from "../../../shared/dataset";
import { settleRound } from "../../../shared/payout";
import { DEMO_COINS } from "../../../shared/rules";
import {
  addPayouts,
  coinsFor,
  LedgerSchema,
  noBets,
  placeBet,
  PlaceEventSchema,
  undoBet,
  UndoEventSchema,
} from "../domain/ledger";
import { betRejections, ledgerOr } from "./events";

const DEMO_BOARD = boardOf(DEMO_DATASET, DEMO_SONG);

/** 練習用のコインを配り直す。 */
const fresh = (teamIds: readonly string[]) => ({ coins: coinsFor(teamIds, DEMO_COINS), ...noBets });

/** 練習の層。本番の機械とは別に持ち、終わったら捨てる。時間制限はない。開示の結果は端末が賭けと練習の曲から出す。 */
export const demoMachine = createMachine({
  id: "demo",
  // 保存する形が変わったら上げる。違う版の保存は戻さない。
  // 2: 台帳に取り消しの記録（undone）を足した
  version: "2",
  schemas: {
    input: v.object({ teamIds: v.array(v.string()) }),
    context: LedgerSchema,
    events: {
      "bet.place": PlaceEventSchema,
      "bet.undo": UndoEventSchema,
      demoReveal: types<{}>(),
      demoRetry: types<{}>(),
      /** ロビーのデモ中に司会者がチームを足した。 */
      addTeam: types<{ teamId: string }>(),
    },
    rejections: betRejections,
  },
  context: ({ input }) => fresh(input.teamIds),
  on: {
    addTeam: { context: ({ context, event }) => ({ coins: { ...context.coins, [event.teamId]: DEMO_COINS } }) },
  },
  initial: "practicing",
  states: {
    practicing: {
      on: {
        "bet.place": ({ context, event, reject }) => ledgerOr(placeBet(context, event, DEMO_BOARD), reject),
        "bet.undo": ({ context, event, reject }) => ledgerOr(undoBet(context, event), reject),
        demoReveal: {
          target: "practiceRevealed",
          context: ({ context }) => ({
            coins: addPayouts(context.coins, settleRound(context.bets, DEMO_DATASET, DEMO_SONG).payouts),
          }),
        },
      },
    },
    practiceRevealed: {
      // チームが増えたら残高にも足すので、残高のキーがそのままチームの並び
      on: { demoRetry: { target: "practicing", context: ({ context }) => fresh(Object.keys(context.coins)) } },
    },
  },
});
