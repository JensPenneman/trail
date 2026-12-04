/** When the oldest of the marks was written. */
export function oldestOf(
  marks: readonly { readonly createdAt: Temporal.Instant }[],
): Temporal.Instant | undefined {
  return marks.reduce<Temporal.Instant | undefined>(
    (oldest, mark) =>
      oldest === undefined || Temporal.Instant.compare(mark.createdAt, oldest) < 0
        ? mark.createdAt
        : oldest,
    undefined,
  );
}
