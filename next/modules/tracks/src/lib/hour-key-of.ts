/** The key of the UTC hour an instant falls in: `YYYY-MM-DDTHH`, as the hour rows are keyed. */
export const hourKeyOf = (at: Temporal.ZonedDateTime): string =>
  `${at.toPlainDate().toString()}T${String(at.hour).padStart(2, '0')}`;
