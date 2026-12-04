import type { DecideContext, Gen, Id } from '@keelwerk/core';
import type { TracksBase } from '../base.ts';
import { allPages } from './all-pages.ts';

/** The local days of a device that have a live mark (a refresh that takes a mark archives it). */
export function* markedDates(
  ctx: DecideContext<TracksBase>,
  deviceId: Id<'devices.device'>,
): Gen<Set<string>> {
  const marks = yield* allPages((after) =>
    ctx.load.tracks.dayMark.many({
      where: {
        deviceId,
        ...(after === undefined ? {} : { id: { gt: after as Id<'tracks.dayMark'> } }),
      },
      sort: [{ field: 'id', direction: 'asc' }],
      limit: 200,
    }),
  );
  return new Set(marks.map((mark) => mark.date));
}
