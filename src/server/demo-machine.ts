import { createMachine, types } from "xstate";
import { DEMO_DATASET, DEMO_SONG } from "../shared/demo";
import { boardOf } from "../shared/dataset";
import { settleRound } from "../shared/payout";
import { DEMO_COINS } from "../shared/rules";
import {
  addPayouts,
  betRejections,
  coinsFor,
  placeBet,
  undoBet,
  type Ledger,
  type PlaceEvent,
  type UndoEvent,
} from "./room-ledger";

const DEMO_BOARD = boardOf(DEMO_DATASET, DEMO_SONG);

/** 練習用のコインを配り直す。 */
const fresh = (teamIds: readonly string[]) => ({ coins: coinsFor(teamIds, DEMO_COINS), bets: [] });

/** 練習の層。本番の機械とは別に持ち、終わったら捨てる。時間制限はない。開示の結果は端末が賭けと練習の曲から出す。 */
export const demoMachine = createMachine({
  id: "demo",
  // 保存する形が変わったら上げる。違う版の保存は戻さない
  version: "1",
  schemas: {
    input: types<{ teamIds: string[] }>(),
    context: types<Ledger>(),
    events: {
      "bet.place": types<PlaceEvent>(),
      "bet.undo": types<UndoEvent>(),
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
        "bet.place": ({ context, event, reject }) => {
          const ledger = placeBet(context, event, DEMO_BOARD);
          if (typeof ledger === "string") return reject([{ type: ledger }]);
          return { context: ledger };
        },
        "bet.undo": ({ context, event, reject }) => {
          const ledger = undoBet(context, event);
          if (typeof ledger === "string") return reject([{ type: ledger }]);
          return { context: ledger };
        },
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
