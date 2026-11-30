/** A stored record: the reader's record as JSON (instants as ISO texts with milliseconds). */
export type Stored = { readonly [name: string]: unknown };

export type ByList<T> = {
  readonly positions: T;
  readonly visits: T;
  readonly trips: T;
  readonly events: T;
};

/** What one UTC hour of a device holds, sealed in one row: each list sorted by its records' keys. */
export interface HourContent extends ByList<readonly Stored[]> {
  /** The number of range deletions already applied to this row (from round 3 on; 0 until then). */
  readonly mark: number;
}
