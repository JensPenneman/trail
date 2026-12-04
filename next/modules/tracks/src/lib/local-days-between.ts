import { localDateOf } from './local-date-of.ts';

/** The local days `[from, to]` touches in a time zone, both ends included, oldest first. */
export function localDaysBetween(
  from: Temporal.Instant,
  to: Temporal.Instant,
  timeZone: string,
): string[] {
  const last = localDateOf(to, timeZone);
  const days: string[] = [];
  for (
    let day = Temporal.PlainDate.from(localDateOf(from, timeZone));
    day.toString() <= last;
    day = day.add({ days: 1 })
  ) {
    days.push(day.toString());
  }
  return days;
}
