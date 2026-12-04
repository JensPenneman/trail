import { defineQuery, errors, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { DistanceAccumulator } from '@trail-next/pipeline/tracks/distance-accumulator';
import { simplifyTrack } from '@trail-next/pipeline/tracks/simplify-track';
import { type TrackPoint, trackSegments } from '@trail-next/pipeline/tracks/track-segments';
import { TrackThinner } from '@trail-next/pipeline/tracks/track-thinner';
import { tracksBase } from '../base.ts';
import { contentOf } from '../lib/content-of.ts';
import { hourKeysBetween } from '../lib/hour-keys-between.ts';
import { numberOrNull } from '../lib/number-or-null.ts';
import { ownDeviceId } from '../lib/own-device-id.ts';
import { readHours } from '../lib/read-hours.ts';

/** The longest range one call takes: 93 days and the hour that a range off the hour reaches into. */
const mostMilliseconds = 93 * 86_400_000;
/** Points held before thinning starts (production's figure): the memory of a long range is bounded by it. */
const holdLimit = 200_000;

/**
 * The track of one of the signed-in person's devices in `[from, to)`, as production draws it: the
 * points with an accuracy of at most `maxAccuracy` (or none), the jitter-suppressed distance over
 * all of them, then the segments simplified by one tolerance down to `maxPoints`. The hour rows are
 * read in turns and only the compact points are held; `points` is JSON text of the compact
 * points (`[lon, lat, seconds, speed, accuracy, altitude]`).
 */
export const rawTrack = defineQuery(tracksBase, {
  input: shape({
    deviceId: field.ref(devices, 'device'),
    from: field.instant(),
    to: field.instant(),
    maxAccuracy: field.integer({ min: 5, max: 5_000 }),
    maxPoints: field.integer({ min: 100, max: 50_000 }),
  }),
  output: shape({
    total: field.integer(),
    returned: field.integer(),
    simplified: field.boolean(),
    distanceM: field.float(),
    firstAt: field.string().optional(),
    lastAt: field.string().optional(),
    points: field.text(),
  }),
  principal: 'user',
  *read(input, ctx) {
    const [fromMs, toMs] = [input.from.epochMilliseconds, input.to.epochMilliseconds];
    if (toMs <= fromMs || toMs - fromMs > mostMilliseconds) {
      throw errors.validation('The range is empty or longer than 93 days.');
    }
    const deviceId = yield* ownDeviceId(
      ctx,
      ctx.principal.subject,
      input.deviceId as Id<'devices.device'>,
    );
    const distance = new DistanceAccumulator();
    const thinner = new TrackThinner(holdLimit);
    let total = 0;
    let firstAt: string | undefined;
    let lastAt: string | undefined;
    yield* readHours(ctx, deviceId, hourKeysBetween(input.from, input.to), (row) => {
      for (const position of contentOf(row).positions) {
        const recordedAt = String(position.recordedAt);
        const at = Date.parse(recordedAt);
        const accuracy = numberOrNull(position.horizontalAccuracy);
        if (at < fromMs || at >= toMs || (accuracy !== null && accuracy > input.maxAccuracy)) {
          continue;
        }
        const [lon, lat] = [Number(position.lon), Number(position.lat)];
        total += 1;
        firstAt ??= recordedAt;
        lastAt = recordedAt;
        distance.add({ lat, lon, t: at / 1000, accuracy });
        thinner.add([
          lon,
          lat,
          Math.floor(at / 1000),
          numberOrNull(position.speed),
          accuracy,
          numberOrNull(position.altitude),
        ]);
      }
      return false;
    });
    const points: TrackPoint[] = simplifyTrack(trackSegments(thinner.finish()), input.maxPoints);
    return {
      total,
      returned: points.length,
      simplified: points.length < total,
      distanceM: Math.round(distance.totalM * 10) / 10,
      ...(firstAt === undefined ? {} : { firstAt }),
      ...(lastAt === undefined ? {} : { lastAt }),
      points: JSON.stringify(points),
    };
  },
});
