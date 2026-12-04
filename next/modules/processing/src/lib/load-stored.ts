import type { DecideContext, Id } from '@keelwerk/core';
import type { ProcessingBase } from '../base.ts';
import { chunksOf } from './chunks-of.ts';
import { hoursPerLoad } from './hours-per-load.ts';
import type { StoredSegment } from './stored-segment.ts';

/** The days before a window whose stored segments are read: a stay that began earlier is cut at the window's start. */
const daysBack = 8;
const dayS = 86_400;
const dayKey = (epochSeconds: number) => new Date(epochSeconds * 1000).toISOString().slice(0, 10);

/** The stored segment days of a device from the day of `from` (less `daysBack`) to the day of `to` (epoch seconds), and their segments, oldest first. */
export function* loadStored(
  ctx: DecideContext<ProcessingBase>,
  deviceId: Id<'devices.device'>,
  from: number,
  to: number,
) {
  const days: string[] = [];
  for (let at = Math.floor((from - daysBack * dayS) / dayS) * dayS; at <= to; at += dayS)
    days.push(dayKey(at));
  const found = yield* ctx.all(
    chunksOf(days, hoursPerLoad).map((day) =>
      ctx.load.processing.segmentDay.many({
        where: { deviceId, day: { in: day } },
        limit: hoursPerLoad,
      }),
    ),
  );
  const rows = found.flat();
  const segments = rows
    .flatMap((row) => JSON.parse(row.content) as StoredSegment[])
    .sort((a, b) => a.startT - b.startT);
  return { rows, segments };
}
