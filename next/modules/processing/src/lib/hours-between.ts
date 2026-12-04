import { hourKey } from './hour-key.ts';

const hourS = 3600;

/** The keys of every UTC hour from the one that holds `from` to the one that holds `to` (epoch seconds, inclusive). */
export function hoursBetween(from: number, to: number): string[] {
  const keys: string[] = [];
  for (let at = Math.floor(from / hourS) * hourS; at <= to; at += hourS) keys.push(hourKey(at));
  return keys;
}
