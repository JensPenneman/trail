import { describe, expect, it } from "vitest";
import { judge, type Pair, percentile } from "../b9-stats.ts";

/** 400 kept times of one block (ms), the same in every pair: 100 to 140 in a fixed order. */
const base = Array.from({ length: 400 }, (_, i) => 100 + ((i * 37) % 41));
/** Eight pairs; the arm with the mirror on takes `1 + r` times as long as the one with it off. */
const pairsOf = (rates: number[]): Pair[] =>
  rates.map((r) => ({ off: base, on: base.map((value) => value * (1 + r)) }));
const round = (n: number) => Math.round(n * 1000) / 1000;

describe("percentile", () => {
  const ten = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
  it("is the nearest rank", () => {
    expect(percentile(ten, 0.5)).toBe(5);
    expect(percentile(ten, 0.95)).toBe(10);
    expect(percentile(ten, 0.1)).toBe(1);
    expect(percentile([7], 0.95)).toBe(7);
    expect(percentile([], 0.5)).toBeNaN();
  });
});

describe("the judgement of R50 point 3", () => {
  it("passes a difference of 2 % at every pair", () => {
    const verdict = judge(1, pairsOf(Array(8).fill(0.02)), false);
    expect(verdict).toMatchObject({
      nOff: 3200,
      nOn: 3200,
      medianOff: 120,
      p95Off: 138,
      outcome: 0,
    });
    expect(round(verdict.median.difference)).toBe(0.02);
    expect(round(verdict.p95.upper)).toBe(0.02);
  });

  const skewed = [0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.2];

  it("replays once when the differences are within 10 % but an upper end is above 15 %", () => {
    const first = judge(1, pairsOf(skewed), false);
    expect([round(first.median.difference), round(first.p95.difference)]).toEqual([0.037, 0.078]);
    expect(round(first.p95.upper)).toBe(0.174);
    expect(first.outcome).toBe(1);
  });

  it("goes to the lead when the replay shows the same", () => {
    expect(judge(1, pairsOf(skewed), true).outcome).toBe(2);
  });

  it("goes to the lead when fewer than 3,000 uploads are kept in an arm", () => {
    const few = pairsOf(Array(7).fill(0.02));
    expect(judge(1, few, false)).toMatchObject({ nOff: 2800, outcome: 2 });
  });

  /**
   * Ten pairs of 300 kept uploads; in the arm off 280 take 1,000 ms and 20 take 2,000 ms, in the arm on
   * `middle` and `tail` ms: the median is that of the 280 and the 95th percentile that of the 20, so each moves alone.
   * The first `slow` pairs have all of their 280 at `middle` (the others at 1,000).
   */
  const shaped = (middle: number, tail: number, slow = 10): Pair[] =>
    Array.from({ length: 10 }, (_, n) => ({
      off: [...Array(280).fill(1000), ...Array(20).fill(2000)],
      on: [...Array(280).fill(n < slow ? middle : 1000), ...Array(20).fill(tail)],
    }));

  it.each([
    ["median", 1100, 2000, 0],
    ["median", 1101, 2000, 2],
    ["95th percentile", 1000, 2200, 0],
    ["95th percentile", 1000, 2202, 2],
  ])(
    "judges the %s at the bound of 10 percent (%d, %d ms): outcome %i",
    (_which, middle, tail, outcome) => {
      expect(judge(1, shaped(middle, tail), false).outcome).toBe(outcome);
    },
  );

  /** Four pairs in ten slow in the middle, or one in ten with 4 % of its uploads slow in the tail: no difference of the whole, but a sample that takes them often enough shows one. */
  const rare = (middle: number, tail: number): Pair[] =>
    middle > 1000
      ? shaped(middle, 2000, 4)
      : shaped(1000, 2000).map((pair, n) => ({
          ...pair,
          on: n === 0 ? [...pair.on.slice(0, 180), ...Array(120).fill(tail)] : pair.on,
        }));

  it.each([
    ["median", 1150, 1000, "median", 0.15, 0],
    ["median", 1151, 1000, "median", 0.151, 1],
    ["95th percentile", 1000, 2300, "p95", 0.15, 0],
    ["95th percentile", 1000, 2302, "p95", 0.151, 1],
  ] as const)(
    "judges the upper end of the %s at the bound of 15 percent (%d, %d ms)",
    (_which, middle, tail, key, upper, outcome) => {
      const verdict = judge(1, rare(middle, tail), false);
      expect(verdict[key]).toMatchObject({ difference: 0, upper });
      expect(verdict.outcome).toBe(outcome);
    },
  );
});
