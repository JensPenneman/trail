/** The UTC day of an instant as `YYYY-MM-DD`: the key a person's ingest log is read by. */
export const utcDayOf = (at: Temporal.Instant): string =>
  at.toZonedDateTimeISO('UTC').toPlainDate().toString();
