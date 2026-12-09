import type { DecideContext, Gen, Id } from '@keelwerk/core';
import type { TracksBase } from '../base.ts';
import { contentOf } from './content-of.ts';
import type { Stored } from './hour-content.ts';
import { hourKeysBetween } from './hour-keys-between.ts';
import { numberOrNull } from './number-or-null.ts';
import { type HourRow, readHours } from './read-hours.ts';

/** The longest span back from a deleted part in which the cache looks for what remains. */
const lookBackMs = 24 * 3_600_000;
const mostMotions = 16;
const mostMotionText = 64;

/** The times the cache holds for its position and its battery (undefined where it holds none). */
function cachedTimes(text: string | undefined): {
  position?: number | undefined;
  battery?: number | undefined;
} {
  try {
    const value = JSON.parse(text ?? 'null') as {
      lastLocation?: { recordedAt?: unknown } | null;
      battery?: { recordedAt?: unknown } | null;
    } | null;
    const timeOf = (member: { recordedAt?: unknown } | null | undefined) =>
      typeof member?.recordedAt === 'string' ? Date.parse(member.recordedAt) : undefined;
    return { position: timeOf(value?.lastLocation), battery: timeOf(value?.battery) };
  } catch {
    return {};
  }
}

const positionOf = (record: Stored): RangeReadings['position'] => ({
  lat: Number(record.lat),
  lon: Number(record.lon),
  recordedAt: String(record.recordedAt),
  accuracy: numberOrNull(record.horizontalAccuracy),
  speed: numberOrNull(record.speed),
  altitude: numberOrNull(record.altitude),
  course: numberOrNull(record.course),
  motion: Array.isArray(record.motion)
    ? record.motion
        .filter((text): text is string => typeof text === 'string')
        .slice(0, mostMotions)
        .map((text) => text.slice(0, mostMotionText))
    : [],
});

/** The newest reading the cache takes after a range is deleted: a position, a battery, or none (null). */
export interface RangeReadings {
  readonly position: {
    readonly lat: number;
    readonly lon: number;
    readonly recordedAt: string;
    readonly accuracy: number | null;
    readonly speed: number | null;
    readonly altitude: number | null;
    readonly course: number | null;
    readonly motion: readonly string[];
  } | null;
  readonly battery: {
    readonly level: number | null;
    readonly state: string | null;
    readonly recordedAt: string;
  } | null;
}

/**
 * What the device's cache takes when the records of `[partFrom, partTo)` are deleted, as the JSON of
 * {@link RangeReadings}. The cache changes only when its position or its battery lies in the part,
 * and then the hour rows of the 24 hours before the part are read: the newest position left there
 * and the newest battery reading (a position's battery, the only one the rows keep) take its place.
 * Without such a cache member the answer is empty and no row is read.
 */
export function* rangeReadings(
  ctx: DecideContext<TracksBase>,
  deviceId: Id<'devices.device'>,
  cacheText: string | undefined,
  partFrom: number,
  partTo: number,
): Gen<string> {
  const cached = cachedTimes(cacheText);
  const inPart = (at: number | undefined) => at !== undefined && at >= partFrom && at < partTo;
  if (!inPart(cached.position) && !inPart(cached.battery)) {
    return JSON.stringify({ position: null, battery: null });
  }
  const since = partFrom - lookBackMs;
  const hours = hourKeysBetween(
    Temporal.Instant.fromEpochMilliseconds(since),
    Temporal.Instant.fromEpochMilliseconds(partFrom),
  );
  const rows: HourRow[] = [];
  yield* readHours(ctx, deviceId, hours, (row) => {
    rows.push(row);
    return false;
  });
  let position: RangeReadings['position'] = null;
  let battery: RangeReadings['battery'] = null;
  let positionAt = Number.NEGATIVE_INFINITY;
  let batteryAt = Number.NEGATIVE_INFINITY;
  for (const row of rows) {
    for (const record of contentOf(row).positions) {
      const at = Date.parse(String(record.recordedAt));
      if (!(at >= since && at < partFrom)) continue;
      if (at > positionAt) {
        positionAt = at;
        position = positionOf(record);
      }
      const level = numberOrNull(record.batteryLevel);
      const state = typeof record.batteryState === 'string' ? record.batteryState : null;
      if ((level !== null || state !== null) && at > batteryAt) {
        batteryAt = at;
        battery = { level, state, recordedAt: String(record.recordedAt) };
      }
    }
  }
  return JSON.stringify({ position, battery } satisfies RangeReadings);
}
