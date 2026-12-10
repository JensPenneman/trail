/** The instant of the epoch: what an emptied day keeps in place of its first and last instant (none is left). */
export const epochInstant = (): Temporal.Instant => Temporal.Instant.fromEpochMilliseconds(0);
