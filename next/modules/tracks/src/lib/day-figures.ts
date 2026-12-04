import type { Gen, Id, ReadContext } from '@keelwerk/core';
import { DistanceAccumulator } from '@trail-next/pipeline/tracks/distance-accumulator';
import type { TracksBase } from '../base.ts';
import { contentOf } from './content-of.ts';
import { dayRange } from './day-range.ts';
import { hourKeysBetween } from './hour-keys-between.ts';
import { readHours } from './read-hours.ts';

/** Daily distance counts only the positions that are reasonably accurate. */
const distanceMaxAccuracy = 100;

/** What one local day of one device comes to. */
export interface DayFigures {
  readonly points: number;
  readonly distanceM: number;
  readonly firstAt: Temporal.Instant;
  readonly lastAt: Temporal.Instant;
}

/**
 * The totals of a device's local day in a time zone, from its hour rows: every position counts, the
 * distance (jitter-suppressed, to a tenth of a metre) only from positions of accuracy 100 m or
 * better. The hour rows keep their positions in order, so the hours are walked once and nothing but
 * one hour is held. A day without positions has no figures.
 */
export function* dayFigures(
  ctx: Pick<ReadContext<TracksBase>, 'load'>,
  deviceId: Id<'devices.device'>,
  date: string,
  timeZone: string,
): Gen<DayFigures | undefined> {
  const { from, to } = dayRange(date, timeZone);
  const [start, end] = [from.epochMilliseconds, to.epochMilliseconds];
  const distance = new DistanceAccumulator();
  let points = 0;
  let first: number | undefined;
  let last = 0;
  yield* readHours(ctx, deviceId, hourKeysBetween(from, to), (row) => {
    for (const position of contentOf(row).positions) {
      const at = Date.parse(String(position.recordedAt));
      if (at < start || at >= end) continue;
      points += 1;
      first ??= at;
      last = at;
      const accuracy =
        typeof position.horizontalAccuracy === 'number' ? position.horizontalAccuracy : null;
      if (accuracy === null || accuracy <= distanceMaxAccuracy) {
        distance.add({
          lat: Number(position.lat),
          lon: Number(position.lon),
          t: at / 1000,
          accuracy,
        });
      }
    }
    return false;
  });
  if (first === undefined) return undefined;
  return {
    points,
    distanceM: Math.round(distance.totalM * 10) / 10,
    firstAt: Temporal.Instant.fromEpochMilliseconds(first),
    lastAt: Temporal.Instant.fromEpochMilliseconds(last),
  };
}
