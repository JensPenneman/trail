/** The instants a local day starts and ends at (`[from, to)`): a day lasts 23 or 25 hours where the clocks change. */
export function dayRange(
  date: string,
  timeZone: string,
): { readonly from: Temporal.Instant; readonly to: Temporal.Instant } {
  const day = Temporal.PlainDate.from(date);
  return {
    from: day.toZonedDateTime(timeZone).toInstant(),
    to: day.add({ days: 1 }).toZonedDateTime(timeZone).toInstant(),
  };
}
