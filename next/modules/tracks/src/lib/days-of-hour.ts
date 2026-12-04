import { localDaysBetween } from './local-days-between.ts';

const hourMs = 3_600_000;

/** The local days the UTC hour of a key (`YYYY-MM-DDTHH`) touches: two where a local midnight falls inside it. */
export function daysOfHour(key: string, timeZone: string): string[] {
  const start = Temporal.Instant.from(`${key}:00:00Z`);
  return localDaysBetween(start, start.add({ milliseconds: hourMs - 1 }), timeZone);
}
