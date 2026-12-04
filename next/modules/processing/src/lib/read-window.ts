import type { DecideContext, Gen, Id } from '@keelwerk/core';
import type {
  ManualTrip,
  RawPoint,
  VisitSpan,
} from '@trail-next/pipeline/processing/pipeline-types';
import type { ProcessingBase } from '../base.ts';
import { chunksOf } from './chunks-of.ts';
import { hoursPerRead } from './hours-per-read.ts';
import { readHour } from './read-hour.ts';
import type { StoredVisit } from './stored-records.ts';
import { visitSpans } from './visit-spans.ts';

/** What a window's hour rows hold, as the pipeline reads it. */
export interface WindowRecords {
  readonly hours: number;
  /** Whole seconds, oldest first. */
  readonly points: RawPoint[];
  /** One per arrival, oldest first; one without a departure ends by the next arrival. */
  readonly visits: VisitSpan[];
  readonly trips: ManualTrip[];
}

/**
 * Reads the hour rows of the keys in turns of `hoursPerRead`: each turn is loaded, cut into points,
 * visits and trips and let go before the next, so the text held at once is a few hours, not the
 * window. Only the points stay, as the small records the pipeline needs.
 */
export function* readWindow(
  ctx: DecideContext<ProcessingBase>,
  deviceId: Id<'devices.device'>,
  keys: readonly string[],
): Gen<WindowRecords> {
  const points: RawPoint[] = [];
  const reports: StoredVisit[] = [];
  const trips: ManualTrip[] = [];
  let hours = 0;
  for (const hour of chunksOf(keys, hoursPerRead)) {
    const rows = yield* ctx.load.tracks.trackHour.many({
      where: { deviceId, hour: { in: hour } },
      limit: hoursPerRead,
    });
    hours += rows.length;
    for (const row of rows) {
      const read = readHour(row.content);
      for (const point of read.points) points.push(point);
      reports.push(...read.visits);
      trips.push(...read.trips);
    }
  }
  points.sort((a, b) => a.t - b.t);
  trips.sort((a, b) => a.startedAt - b.startedAt);
  return { hours, points, visits: visitSpans(reports), trips };
}
