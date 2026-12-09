import { oneDecimal } from './one-decimal.ts';

/** Metres per second as kilometres per hour, to one decimal. */
export const kmhOf = (metresPerSecond: number): number => oneDecimal(metresPerSecond * 3.6);
