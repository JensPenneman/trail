/** What one pass did, as counts. */
export interface PassCounts {
  readonly dirtyRows: number;
  readonly hoursRead: number;
  readonly points: number;
  readonly hoursWritten: number;
  readonly daysWritten: number;
  readonly segments: number;
}

export const noPass: PassCounts = {
  dirtyRows: 0,
  hoursRead: 0,
  points: 0,
  hoursWritten: 0,
  daysWritten: 0,
  segments: 0,
};
