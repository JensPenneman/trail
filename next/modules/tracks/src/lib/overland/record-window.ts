import { recordLimits } from './record-limits.ts';

/** The part of `[fromMs, toMs)` in which a record received at `receivedAtMs` may carry its instant. */
export function recordWindow(
  fromMs: number,
  toMs: number,
  receivedAtMs: number,
): { fromMs: number; toMs: number } {
  return {
    fromMs: Math.max(fromMs, recordLimits.earliestMs),
    toMs: Math.min(toMs, receivedAtMs + recordLimits.maxFutureMs),
  };
}
