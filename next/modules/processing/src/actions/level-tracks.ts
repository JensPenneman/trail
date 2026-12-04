import { defineQuery, errors, field, type Id, shape } from '@keelwerk/core';
import { devices } from '@trail-next/module-devices';
import { processingBase } from '../base.ts';
import { levelPoints } from '../lib/level-points.ts';
import { buildTracks } from '../lib/level-tracks.ts';
import type { Value } from '../lib/level-value.ts';
import { type Level, levels } from '../lib/levels.ts';
import { ownDevice } from '../lib/own-device.ts';
import { ownEnd } from '../lib/own-end.ts';
import { serveSegments } from '../lib/serve-segments.ts';
import { stayReach } from '../lib/stay-reach.ts';
import { storedBetween } from '../lib/stored-between.ts';

const mostMilliseconds = 93 * 86_400_000;
const values = ['speed', 'altitude', 'accuracy'] as const;

/**
 * The tracks of one of the signed-in person's devices in `[from, to)` at a level of calculation, as
 * the dashboard draws them (`buildTracks`): `segments` is JSON text of the pieces with their points,
 * `available` the level every point reached, `simplified` whether points were left out to stay within
 * `maxPoints`. The rows are read in turns and only the compact points are held.
 */
export const levelTracks = defineQuery(processingBase, {
  input: shape({
    deviceId: field.ref(devices, 'device'),
    from: field.instant(),
    to: field.instant(),
    level: field.enum(levels),
    values: field.list(field.enum(values)),
    maxPoints: field.integer({ min: 100, max: 50_000 }),
  }),
  output: shape({
    segments: field.text(),
    available: field.enum(levels),
    simplified: field.boolean(),
  }),
  principal: 'user',
  *read(input, ctx) {
    const [fromMs, toMs] = [input.from.epochMilliseconds, input.to.epochMilliseconds];
    if (toMs <= fromMs || toMs - fromMs > mostMilliseconds)
      throw errors.validation('The range is empty or longer than 93 days.');
    const device = yield* ownDevice(
      ctx,
      ctx.principal.subject,
      input.deviceId as Id<'devices.device'>,
    );
    const range = { from: fromMs / 1000, to: toMs / 1000 };
    const level = input.level as Level;
    const served =
      level === 'inferred'
        ? serveSegments(
            yield* storedBetween(ctx, device.id, range.from - stayReach, range.to + stayReach),
          ).filter((segment) => segment.startT < range.to && segment.endT > range.from)
        : [];
    const ends = new Set(
      served.flatMap((segment) => [segment.startT, segment.endT, ownEnd(segment, segment.endT)]),
    );
    const entries = yield* levelPoints(ctx, device.id, range, level, input.values as Value[], ends);
    const answer = buildTracks(device.id, level, entries, served, input.maxPoints);
    return {
      segments: JSON.stringify(answer.segments),
      available: answer.available,
      simplified: answer.simplified,
    };
  },
});
