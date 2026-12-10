/**
 * オラクルが共有する、本物の関数が投げた例外の扱い。駆動は例外を "error" の観察として記録し（投げたまま落とさない）、
 * 判定はどの法則より先に「本物は落ちない」で断る。どのオラクルも `oracleProperty(guarded({ ... }))` の形で書き、本物は
 * 駆動の中で import する（読み込みで投げた例外も観察にするため。型だけは上で import してよい）。
 * テストを登録しない。
 */
import { differs, violation } from "@tanstack/oracles";
import type { Calibration, Observation, OraclePropertyOptions, Verdict } from "@tanstack/oracles";

/** 本物の関数が投げた例外の観察（なければ undefined）。 */
const errorOf = (trace: readonly Observation[]) => trace.find((each) => each.checkpoint === "error");

const messageOf = (thrown: unknown) => (thrown instanceof Error ? `${thrown.name}: ${thrown.message}` : String(thrown));

/**
 * 判定を包み、例外の観察があれば「本物は落ちない」で断る。本物の出力が決まった形でなく、判定が読めずに投げたとき
 * （ないはずの値を読んだとき）は「出力の形」で断る。
 */
const rejectingErrors =
  <P, E>(check: (plan: P, trace: readonly Observation[], expected: E) => Verdict) =>
  (plan: P, trace: readonly Observation[], expected: E): Verdict => {
    const crashed = errorOf(trace);
    if (crashed) return differs("error", "本物は落ちない", crashed.value, null, "本物の関数が例外を投げた")!;
    try {
      return check(plan, trace, expected);
    } catch (error) {
      return violation("check", `本物の出力を読めない（${messageOf(error)}）`, "出力の形");
    }
  };

/** 届いた局面の判定を包み、例外の観察があるか、出力が読めなければ、何も届かなかったことにする（判定が断る）。 */
const reachingErrors =
  <P, E>(reached: (plan: P, trace: readonly Observation[], expected: E) => Iterable<string>) =>
  (plan: P, trace: readonly Observation[], expected: E): Iterable<string> => {
    if (errorOf(trace)) return [];
    try {
      return [...reached(plan, trace, expected)];
    } catch {
      return [];
    }
  };

/**
 * [test/calibration] オラクルに較正が1つもないと、ここで型が合わない。なぜ: 間違った答えを法則が断れるか分からない。
 * 代わりに: 断るはずの壊し方を calibrations に1つ以上書く（例: test/oracles/chip-layout.oracle.test.ts）。
 */
type Calibrated<H, P> = { calibrations: readonly [Calibration<H, P>, ...Calibration<H, P>[]] };

/** オラクルの設定の駆動、判定、届いた局面を、上の3つで包む。較正のないオラクルは書けない（Calibrated）。 */
export function guarded<const H, E, P = H>(
  options: OraclePropertyOptions<H, E, P> & Calibrated<H, P>,
): OraclePropertyOptions<H, E, P> {
  const { driver, check, reached } = options;
  return {
    ...options,
    driver: async (plan, observe) => {
      try {
        await driver(plan, observe);
      } catch (error) {
        observe("error", messageOf(error));
      }
    },
    check: rejectingErrors(check),
    ...(reached ? { reached: reachingErrors(reached) } : {}),
  };
}
