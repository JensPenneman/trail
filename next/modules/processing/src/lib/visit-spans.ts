import type { VisitSpan } from '@trail-next/pipeline/processing/pipeline-types';
import { secondsOf } from './seconds-of.ts';
import type { StoredVisit } from './stored-records.ts';

const open = (visit: StoredVisit) => (visit.departedAt === null ? 1 : 0);

/**
 * The visits the phone reported as the pipeline reads them: one per arrival (the report with its
 * departure, else the newest), oldest first; one without a departure ends by the next arrival.
 */
export function visitSpans(reports: readonly StoredVisit[]): VisitSpan[] {
  const reported = new Map<number, StoredVisit>();
  for (const report of reports) {
    if (report.arrivedAt === null) continue;
    const arrival = secondsOf(report.arrivedAt);
    const before = reported.get(arrival);
    if (
      before === undefined ||
      open(report) < open(before) ||
      (open(report) === open(before) && report.recordedAt > before.recordedAt)
    )
      reported.set(arrival, report);
  }
  const arrivals = [...reported.keys()].sort((a, b) => a - b);
  return arrivals.map((arrival, index): VisitSpan => {
    const visit = reported.get(arrival) as StoredVisit;
    const next = arrivals[index + 1];
    return {
      arrivedAt: arrival,
      departedAt: visit.departedAt === null ? null : secondsOf(visit.departedAt),
      endsBy: visit.departedAt !== null || next === undefined ? null : next,
      lat: visit.lat,
      lon: visit.lon,
      accuracy: visit.horizontalAccuracy,
    };
  });
}
