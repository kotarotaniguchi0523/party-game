import { describe, expect, it } from "vite-plus/test";
import { CHIP_SHAPE, layoutPile, type PileChip } from "../src/client/chip-layout";

// チップの山の形のうち、src/client/chip-layout.ts の冒頭の説明 4 と 5、CHIP_SHAPE の説明が決めていること。
// - 列はカードの左下の角から右下の角まで散らす（真ん中に対して左右が同じ）。4列からはチップを小さくする
// - 小さくしても、チップの絵の縦横の比と、1段ごとに見える縁の厚みの比は変わらない（絵の比は CHIP_SHAPE に合わせてある）
// - チームの賭けが 1000 以上になったら、そのチームの最初の列の足もとに、寝かせたチップと金貨を散らす

const chips = (teamId: string, amount: number, count: number): PileChip[] =>
  Array.from({ length: count }, (_, i) => ({ opId: `${teamId}:${amount}:${i}`, teamId, amount, pending: false }));
const teams = (n: number) => Array.from({ length: n }, (_, i) => `t${i + 1}`);
/** チームごとに `amount` のチップを `count` 枚ずつ置いた山。 */
const pileOf = (n: number, amount: number, count = 1) =>
  layoutPile(
    teams(n).flatMap((teamId) => chips(teamId, amount, count)),
    teams(n),
  );

describe("列の散らし方", () => {
  it("いちばん左の列といちばん右の列は、カードの真ん中から同じだけ離れる", () => {
    for (const n of [2, 3, 5, 8]) {
      // Act
      const xs = pileOf(n, 10).columns.map((column) => column.x);

      // Assert
      expect(Math.min(...xs), `${n}列`).toBeCloseTo(-Math.max(...xs), 3);
    }
  });

  it("8列のチップは、1列のときより小さい", () => {
    // Act
    const one = pileOf(1, 100).chips[0]!.w;
    const eight = pileOf(8, 100).chips[0]!.w;

    // Assert
    expect(eight).toBeLessThan(one);
  });
});

describe("小さくしたチップの形", () => {
  it("絵の縦横の比は、列の数で変わらない", () => {
    // Act
    const ratio = (n: number) => {
      const { w, h } = pileOf(n, 100).chips[0]!;
      return h / w;
    };

    // Assert
    expect(ratio(8)).toBeCloseTo(ratio(1), 2);
  });

  it("1段ごとに上がる高さ（縁の厚み）と直径の比は、列の数で変わらず、CHIP_SHAPE の比になる", () => {
    // Act: 10 のチップを3枚ずつ。どの列も詰めずに収まる
    const step = (n: number) => {
      const [first, second] = pileOf(n, 10, 3).chips.filter((each) => each.team === 0);
      return (second!.y - first!.y) / first!.w;
    };

    // Assert
    const expected = CHIP_SHAPE[10].edge / CHIP_SHAPE[10].size;
    expect(step(1)).toBeCloseTo(expected, 2);
    expect(step(8)).toBeCloseTo(expected, 2);
  });
});

describe("足もとに散らすもの", () => {
  it("2000 賭けたチームには、寝かせたチップと金貨を同じ数だけ散らす", () => {
    // Act
    const { loose } = layoutPile(chips("t1", 500, 4), ["t1"]);

    // Assert
    const kinds = loose.map((item) => item.kind);
    expect(kinds.filter((kind) => kind === "chip")).toHaveLength(2);
    expect(kinds.filter((kind) => kind === "coin")).toHaveLength(2);
  });

  it("散らすものは、ほかのチームの列より、そのチームの最初の列の近くに置く", () => {
    // Arrange: 2チームが 2000 ずつ賭け、それぞれ3列に広がる
    const layout = layoutPile([...chips("t1", 500, 4), ...chips("t2", 500, 4)], ["t1", "t2"]);
    const firstColumnX = (teamId: string) => layout.columns.find((column) => column.teamId === teamId)!.x;
    const homes = [firstColumnX("t1"), firstColumnX("t2")];

    for (const item of layout.loose) {
      // Act
      const own = Math.abs(item.x - homes[item.team]!);
      const other = Math.abs(item.x - homes[1 - item.team]!);

      // Assert
      expect(own, item.key).toBeLessThan(other);
    }
  });
});
