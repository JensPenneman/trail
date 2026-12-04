import { randomFor } from "../load/lib/random.js";

/** Nearest rank: the smallest value with at least `p` of the values at or below it. */
export function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] ?? Number.NaN;
}

/** One pair of blocks: the kept times (ms) of the arm with the mirror off and of the arm with it on. */
export interface Pair {
  off: number[];
  on: number[];
}

const pooled = (pairs: readonly Pair[], arm: keyof Pair) => pairs.flatMap((pair) => pair[arm]);
/** on ÷ off − 1, to nine places: exactly 10 % (1.1 − 1 in floating point is 0.10000000000000009) must be 10 %. */
const ratio = (pairs: readonly Pair[], p: number) =>
  Math.round((percentile(pooled(pairs, "on"), p) / percentile(pooled(pairs, "off"), p) - 1) * 1e9) /
  1e9;

export interface Verdict {
  nOff: number;
  nOn: number;
  medianOff: number;
  medianOn: number;
  p95Off: number;
  p95On: number;
  /** on ÷ off − 1, and the upper end of the 90 % interval of the bootstrap over the pairs. */
  median: { difference: number; upper: number };
  p95: { difference: number; upper: number };
  /** 0 passes, 1 replays one more set (the differences are within 10 % but an upper end is above 15 %), 2 goes to the lead. */
  outcome: 0 | 1 | 2;
}

/** The judgement of R50 point 3 on the pairs kept (`replayed`: the second set is already in them). */
export function judge(seed: number, pairs: readonly Pair[], replayed: boolean): Verdict {
  const random = randomFor("t24", "bootstrap", seed);
  const upper = (p: number) => {
    const draws = Array.from({ length: 2000 }, () =>
      ratio(
        Array.from(
          { length: pairs.length },
          () => pairs[Math.floor(random() * pairs.length)] as Pair,
        ),
        p,
      ),
    );
    return percentile(draws, 0.95);
  };
  const verdict = {
    nOff: pooled(pairs, "off").length,
    nOn: pooled(pairs, "on").length,
    medianOff: percentile(pooled(pairs, "off"), 0.5),
    medianOn: percentile(pooled(pairs, "on"), 0.5),
    p95Off: percentile(pooled(pairs, "off"), 0.95),
    p95On: percentile(pooled(pairs, "on"), 0.95),
    median: { difference: ratio(pairs, 0.5), upper: upper(0.5) },
    p95: { difference: ratio(pairs, 0.95), upper: upper(0.95) },
  };
  const within = verdict.median.difference <= 0.1 && verdict.p95.difference <= 0.1;
  const bound = verdict.median.upper <= 0.15 && verdict.p95.upper <= 0.15;
  const enough = verdict.nOff >= 3000 && verdict.nOn >= 3000;
  const outcome = !enough ? 2 : within && bound ? 0 : within && !replayed ? 1 : 2;
  return { ...verdict, outcome };
}
