import { realOrNull } from './real-or-null.ts';

export function nonNegativeRealOrNull(value: unknown): number | null {
  const number = realOrNull(value);
  return number !== null && number >= 0 ? number : null;
}
