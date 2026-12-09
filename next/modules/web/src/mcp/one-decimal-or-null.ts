import { oneDecimal } from './one-decimal.ts';

/** A number to one decimal, or null when the number is unknown. */
export const oneDecimalOrNull = (value: number | null): number | null =>
  value === null ? null : oneDecimal(value);
