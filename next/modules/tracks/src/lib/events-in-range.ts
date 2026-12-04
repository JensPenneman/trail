import type { Gen, Id, ReadContext } from '@keelwerk/core';
import type { TracksBase } from '../base.ts';
import { contentOf } from './content-of.ts';
import type { Stored } from './hour-content.ts';
import { hourKeysBetween } from './hour-keys-between.ts';
import { readHours } from './read-hours.ts';

/**
 * How far beyond the range hour rows are read: a visit or a trip that began before the range, or a
 * visit whose departure was reported after it, is kept in an hour outside it. A stay or a trip that
 * reaches further than this beyond the range is not found.
 */
const marginHours = 72;

/** The stored visits or trips in and around `[from, to)`, as the hour rows hold them. */
export function* eventsInRange(
  ctx: ReadContext<TracksBase>,
  deviceId: Id<'devices.device'>,
  range: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  list: 'visits' | 'trips',
): Gen<Stored[]> {
  const keys = hourKeysBetween(
    range.from.subtract({ hours: marginHours }),
    range.to.add({ hours: list === 'visits' ? marginHours : 0 }),
  );
  const found: Stored[] = [];
  yield* readHours(ctx, deviceId, keys, (row) => {
    found.push(...contentOf(row)[list]);
    return false;
  });
  return found;
}
