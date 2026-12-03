// The status file: what a reader of the month sees, kept from the verdicts of the days decided.
import type { DayVerdict } from "./judge-days.ts";
import type { LossFlag, RunRecord } from "./judge-state.ts";

export interface Status {
  /** Consecutive clean days per surface (reset by a dirty day, kept by a pause). */
  counters: { s1: number; s2: number };
  /** The last 30 days decided. */
  last: DayVerdict[];
  lastGoodRun: string | null;
  /** The lines the shadow's last sync refused, as of the last run that compared. */
  refusedSyncLines: number;
  loss: LossFlag | null;
  /** The hour a kept file was found lost, until an every-day comparison that began after it compared every day. */
  stateLost: string | null;
}
export const emptyStatus = (): Status => ({
  counters: { s1: 0, s2: 0 },
  last: [],
  lastGoodRun: null,
  refusedSyncLines: 0,
  loss: null,
  stateLost: null,
});

/** The status's counters and list after `verdicts` were decided. */
function counted(status: Status, verdicts: DayVerdict[]): Status {
  const next: Status = { ...status, counters: { ...status.counters }, last: [...status.last] };
  for (const verdict of verdicts) {
    for (const key of ["s1", "s2"] as const) {
      if (verdict[key].verdict === "clean") next.counters[key] += 1;
      else if (verdict[key].verdict === "dirty") next.counters[key] = 0;
    }
    next.last.push(verdict);
  }
  next.last = next.last.slice(-30);
  return next;
}

/** The status with its counters and list counted again over every day's file, as the judge last wrote them. */
export const rebuiltStatus = (status: Status, verdicts: DayVerdict[]): Status =>
  counted({ ...status, counters: { s1: 0, s2: 0 }, last: [] }, verdicts);

/** The status after `verdicts` were decided. */
export function updateStatus(status: Status, verdicts: DayVerdict[], current: RunRecord): Status {
  const next = counted(status, verdicts);
  if (current.result === "compared") {
    next.lastGoodRun = current.hour;
    next.refusedSyncLines = current.refusedSyncLines;
  }
  next.loss = current.loss ?? status.loss;
  return next;
}
