import type { Gen, Id, ReadContext } from '@keelwerk/core';
import type { TracksBase } from '../base.ts';

/** The local days asked for per load of day statistics (the framework answers at most 1,000 rows). */
const datesPerLoad = 168;

/**
 * The first local day from `first` to `last` (both included, `YYYY-MM-DD`, oldest first) that has
 * data: a day statistics row, or the day of a live mark (`marked`: the earliest marked day in the
 * range, which a mark's own text does not let a query find, so the caller reads the marks). Days are
 * asked for in turns of {@link datesPerLoad} and the scan ends at the marked day. Undefined when no
 * day in the range has data.
 */
export function* firstDayWithData(
  ctx: Pick<ReadContext<TracksBase>, 'load'>,
  deviceId: Id<'devices.device'>,
  first: string,
  last: string,
  marked: string | undefined,
): Gen<string | undefined> {
  const end = marked !== undefined && marked < last ? marked : last;
  const stop = Temporal.PlainDate.from(end);
  let day = Temporal.PlainDate.from(first);
  while (Temporal.PlainDate.compare(day, stop) <= 0) {
    const chunk: string[] = [];
    while (chunk.length < datesPerLoad && Temporal.PlainDate.compare(day, stop) <= 0) {
      chunk.push(day.toString());
      day = day.add({ days: 1 });
    }
    const stats = yield* ctx.load.tracks.dayStat.many({
      where: { deviceId, date: { in: chunk } },
      limit: chunk.length,
    });
    const earliest = stats.map((row) => row.date).sort()[0];
    if (earliest !== undefined)
      return marked !== undefined && marked < earliest ? marked : earliest;
  }
  return marked;
}
