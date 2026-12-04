import type { Id } from '@keelwerk/core';
import { personOf } from '@trail-next/module-devices/person-of';
import { noSuchSegment } from '../errors/no-such-segment.ts';
import type { Reading } from './reading.ts';
import { segmentId } from './segment-id.ts';
import { startOfSegmentId } from './start-of-segment-id.ts';
import { storedBetween } from './stored-between.ts';

const dayS = 86_400;

/**
 * The stored segment of the signed-in person with this id, and its device. The id carries the start
 * of the segment, so only the days around it of the person's own devices are looked at; an unknown
 * or malformed id and another person's segment are the same refusal.
 */
export function* findSegment(ctx: Reading, subject: string, id: string) {
  const person = yield* personOf(ctx, subject);
  const startT = startOfSegmentId(id);
  if (person === undefined || startT === undefined) throw noSuchSegment();
  const devices = yield* ctx.load.devices.device.many({
    where: { personId: person.id },
    limit: 200,
  });
  const device = devices.find((one) => segmentId(one.id, startT) === id);
  if (device === undefined) throw noSuchSegment();
  const deviceId = device.id as Id<'devices.device'>;
  const stored = yield* storedBetween(ctx, deviceId, startT - dayS, startT + 2 * dayS);
  const segment = stored.find((one) => one.id === id);
  if (segment === undefined) throw noSuchSegment();
  return { person, deviceId, segment, stored };
}
