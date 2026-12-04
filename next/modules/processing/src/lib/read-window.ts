import type { DecideContext, Gen, Id } from '@keelwerk/core';
import type { ManualTrip, RawPoint } from '@trail-next/pipeline/processing/pipeline-types';
import type { ProcessingBase } from '../base.ts';
import { chunksOf } from './chunks-of.ts';
import { hoursPerRead } from './hours-per-read.ts';
import { readHour } from './read-hour.ts';
import type { StoredVisit } from './stored-records.ts';

/** What one hour row holds, as the pipeline reads it. */
export interface HourRecords {
  readonly key: string;
  readonly points: RawPoint[];
  readonly visits: StoredVisit[];
  readonly trips: ManualTrip[];
}

/**
 * Reads the hour rows of the keys in turns of `hoursPerRead`: each turn is loaded, cut into points,
 * visits and trips and let go before the next, so the text held at once is a few hours, not the
 * window. Only the small records the pipeline needs stay, per hour that has a row.
 */
export function* readHours(
  ctx: DecideContext<ProcessingBase>,
  deviceId: Id<'devices.device'>,
  keys: readonly string[],
): Gen<HourRecords[]> {
  const hours: HourRecords[] = [];
  for (const turn of chunksOf(keys, hoursPerRead)) {
    const rows = yield* ctx.load.tracks.trackHour.many({
      where: { deviceId, hour: { in: turn } },
      limit: hoursPerRead,
    });
    for (const row of rows) hours.push({ key: row.hour, ...readHour(row.content) });
  }
  return hours.sort((a, b) => (a.key < b.key ? -1 : 1));
}
