import { finiteOrNull } from './finite-or-null.ts';

/** iOS (and so Overland) marks invalid readings with negative numbers. */
export function nonNegativeOrNull(value: unknown): number | null {
  const number = finiteOrNull(value);
  return number !== null && number >= 0 ? number : null;
}
