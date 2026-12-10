/** The time limits of a record: it may be at most `maxFutureMs` after the receipt, and no earlier than `earliestMs`. */
export const recordLimits = {
  /** Records may be at most this far in the future (clock skew), otherwise they are rejected. */
  maxFutureMs: 24 * 3_600_000,
  // Older is a reset clock or iOS's `distantPast`, no GPS fix.
  earliestMs: Date.UTC(1990, 0, 1),
};
