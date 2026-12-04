import type { Gen, Id } from '@keelwerk/core';
import { chunksOf } from './chunks-of.ts';
import { hoursPerLoad } from './hours-per-load.ts';
import type { Reading } from './reading.ts';
import type { StoredSegment } from './stored-segment.ts';

const dayS = 86_400;
const dayKey = (epochSeconds: number) => new Date(epochSeconds * 1000).toISOString().slice(0, 10);

/** The UTC days from the one of `from` to the one of `to` (epoch seconds), as keys. */
function daysBetween(from: number, to: number): string[] {
  const days: string[] = [];
  for (let at = Math.floor(from / dayS) * dayS; at <= to; at += dayS) days.push(dayKey(at));
  return days;
}

/** The stored segments of one device that start on the UTC days from `from` to `to` (epoch seconds), oldest first. */
export function* storedBetween(
  ctx: Reading,
  deviceId: Id<'devices.device'>,
  from: number,
  to: number,
): Gen<StoredSegment[]> {
  const found = yield* ctx.all(
    chunksOf(daysBetween(from, to), hoursPerLoad).map((day) =>
      ctx.load.processing.segmentDay.many({
        where: { deviceId, day: { in: day } },
        limit: hoursPerLoad,
      }),
    ),
  );
  return found
    .flat()
    .flatMap((row) => JSON.parse(row.content) as StoredSegment[])
    .sort((a, b) => a.startT - b.startT);
}
