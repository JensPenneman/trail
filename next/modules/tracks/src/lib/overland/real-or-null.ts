import { finiteOrNull } from './finite-or-null.ts';

// Production keeps readings in `real` columns: a number outside float4's normal range would fail
// the upload there, so such a reading is no reading.
const realMax = 3.4028234663852886e38;
const realMinNormal = 1.1754943508222875e-38;

/** A reading production can store in a `real` column, or null. */
export function realOrNull(value: unknown): number | null {
  const number = finiteOrNull(value);
  if (number === null) return null;
  const magnitude = Math.abs(number);
  return magnitude === 0 || (magnitude >= realMinNormal && magnitude <= realMax) ? number : null;
}
