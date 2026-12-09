/** An instant as the account's time zone shows it: ISO 8601 with its UTC offset, e.g. 2026-10-26T09:00:00+01:00. */
export function localTime(instant: Temporal.Instant, zone: string): string {
  return instant
    .toZonedDateTimeISO(zone)
    .toString({ timeZoneName: 'never', calendarName: 'never' });
}
