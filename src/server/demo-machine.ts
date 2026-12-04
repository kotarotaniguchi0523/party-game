import { createMachine, types } from "xstate";
import { DEMO_DATASET, DEMO_SONG } from "../shared/demo";
import { boardOf } from "../shared/dataset";
import { settleRound } from "../shared/payout";
import type { RoundResult } from "../shared/protocol";
import { DEMO_COINS } from "../shared/rules";
import { addPayouts, placeBet, rejectBet, undoBet, type Ledger, type PlaceEvent, type UndoEvent } from "./room-ledger";

export type DemoContext = Ledger & { teamIds: string[]; result: RoundResult | null };

const DEMO_BOARD = boardOf(DEMO_DATASET, DEMO_SONG);

/** 練習用のコインを配り直す。処理済みの操作番号はデモを閉じるまで残す。 */
const fresh = (teamIds: string[]) => ({
  coins: Object.fromEntries(teamIds.map((id) => [id, DEMO_COINS])),
  bets: [],
  result: null,
});

/** 練習の層。本番の機械とは別に持ち、終わったら捨てる。時間制限はない。 */
export const demoMachine = createMachine({
  id: "demo",
  schemas: {
    input: types<{ teamIds: string[] }>(),
    context: types<DemoContext>(),
    events: {
      "bet.place": types<PlaceEvent>(),
      "bet.undo": types<UndoEvent>(),
      demoReveal: types<{}>(),
      demoRetry: types<{}>(),
    },
  },
  context: ({ input }) => ({ teamIds: input.teamIds, ops: {}, ...fresh(input.teamIds) }),
  on: {
    "bet.place": ({ context, event }) => ({ context: rejectBet(context, event.opId, "closed") }),
    "bet.undo": ({ context, event }) => ({ context: rejectBet(context, event.opId, "closed") }),
  },
  initial: "practicing",
  states: {
    practicing: {
      on: {
        "bet.place": ({ context, event }) => ({ context: placeBet(context, event, DEMO_BOARD, true) }),
        "bet.undo": ({ context, event }) => ({ context: undoBet(context, event, true) }),
        demoReveal: ({ context }) => {
          const { answers, deltas, payouts } = settleRound(context.bets, DEMO_DATASET, DEMO_SONG);
          return {
            target: "practiceRevealed",
            context: { coins: addPayouts(context.coins, payouts), result: { answers: [...answers], deltas } },
          };
        },
      },
    },
    practiceRevealed: {
      on: {
        demoRetry: ({ context }) => ({ target: "practicing", context: fresh(context.teamIds) }),
      },
    },
  },
});
