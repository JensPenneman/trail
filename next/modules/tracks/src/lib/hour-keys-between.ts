import { hourKeyOf } from './hour-key-of.ts';

/** The keys of the UTC hours that intersect `[from, to)`, oldest first. */
export function hourKeysBetween(from: Temporal.Instant, to: Temporal.Instant): string[] {
  const keys: string[] = [];
  for (
    let hour = from
      .toZonedDateTimeISO('UTC')
      .round({ smallestUnit: 'hour', roundingMode: 'floor' });
    Temporal.Instant.compare(hour.toInstant(), to) < 0;
    hour = hour.add({ hours: 1 })
  ) {
    keys.push(hourKeyOf(hour));
  }
  return keys;
}
