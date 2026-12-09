import type { Gen, Id, ReadContext } from '@keelwerk/core';
import type { TracksBase } from '../base.ts';
import { dayRange } from './day-range.ts';
import { hourKeysBetween } from './hour-keys-between.ts';

/** The local days looked at per load of hour rows: one load asks for the hours of a turn of days. */
const daysPerLoad = 7;

/** Whether a device has an hour row in the UTC hours that the local days `first` to `last` cover. */
function* hasHourRows(
  ctx: Pick<ReadContext<TracksBase>, 'load'>,
  deviceId: Id<'devices.device'>,
  first: string,
  last: string,
  timeZone: string,
): Gen<boolean> {
  const keys = hourKeysBetween(dayRange(first, timeZone).from, dayRange(last, timeZone).to);
  const rows = yield* ctx.load.tracks.trackHour.many({
    where: { deviceId, hour: { in: keys } },
    limit: 1,
  });
  return rows.length > 0;
}

/**
 * The first local day from `first` to `last` (both included, `YYYY-MM-DD`, oldest first) that has
 * an hour row of the device: a day with visits, trips or events only has one, and no statistics
 * row or live mark. The days are asked for in turns of {@link daysPerLoad}; a turn with a row is
 * then checked day by day. Undefined when no day in the range has a row.
 */
export function* firstDayWithData(
  ctx: Pick<ReadContext<TracksBase>, 'load'>,
  deviceId: Id<'devices.device'>,
  first: string,
  last: string,
  timeZone: string,
): Gen<string | undefined> {
  const stop = Temporal.PlainDate.from(last);
  let turn = Temporal.PlainDate.from(first);
  while (Temporal.PlainDate.compare(turn, stop) <= 0) {
    const days: string[] = [];
    while (days.length < daysPerLoad && Temporal.PlainDate.compare(turn, stop) <= 0) {
      days.push(turn.toString());
      turn = turn.add({ days: 1 });
    }
    const turnFirst = days[0] ?? first;
    const turnLast = days.at(-1) ?? turnFirst;
    if (yield* hasHourRows(ctx, deviceId, turnFirst, turnLast, timeZone)) {
      for (const day of days) {
        if (yield* hasHourRows(ctx, deviceId, day, day, timeZone)) return day;
      }
    }
  }
  return undefined;
}
