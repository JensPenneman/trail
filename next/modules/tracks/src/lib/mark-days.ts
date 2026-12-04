import type { DecideContext, Draft, Gen, Id } from '@keelwerk/core';
import type { TracksBase } from '../base.ts';
import { randomRowId } from './random-row-id.ts';

/** The marks that say a device's local days are stale, to be written in the unit of the caller. */
export function* markDays(
  ctx: DecideContext<TracksBase>,
  owner: { readonly personId: Id<'people.person'>; readonly deviceId: Id<'devices.device'> },
  days: readonly string[],
): Gen<Draft[]> {
  const marks: Draft[] = [];
  for (const date of days) {
    marks.push(
      ctx.write.tracks.dayMark.create({
        id: yield* randomRowId<'tracks.dayMark'>(ctx),
        ...owner,
        date,
      }),
    );
  }
  return marks;
}
