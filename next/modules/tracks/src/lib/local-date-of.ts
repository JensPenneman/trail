/** The local calendar day (`YYYY-MM-DD`) an instant falls on in a time zone. */
export const localDateOf = (at: Temporal.Instant, timeZone: string): string =>
  at.toZonedDateTimeISO(timeZone).toPlainDate().toString();
