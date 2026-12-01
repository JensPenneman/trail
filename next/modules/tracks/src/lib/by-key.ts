import type { Stored } from './hour-content.ts';
import { keyOf } from './key-of.ts';

/** Orders records by their keys. */
export const byKey = (a: Stored, b: Stored): number => {
  const [x, y] = [keyOf(a), keyOf(b)];
  return Number(x > y) - Number(x < y);
};
