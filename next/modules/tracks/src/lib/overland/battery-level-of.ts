import { nonNegativeRealOrNull } from './non-negative-real-or-null.ts';

/** Battery level 0..1; -1 (unknown) and anything out of range become null. */
export const batteryLevelOf = (value: unknown): number | null => {
  const level = nonNegativeRealOrNull(value);
  return level !== null && level <= 1 ? level : null;
};
