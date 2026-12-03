import type { Gen, Id, ReadContext } from '@keelwerk/core';
import type { TracksBase } from '../base.ts';
import { allPages } from './all-pages.ts';
import type { ByList, HourContent, Stored } from './hour-content.ts';
import type { hourLists } from './hour-lists.ts';
import { pageSize } from './page-size.ts';
import { visibleContent } from './visible-content.ts';

const hoursOf = (day: Temporal.PlainDate) =>
  Array.from({ length: 24 }, (_, hour) => `${day.toString()}T${String(hour).padStart(2, '0')}`);

/** What one device and UTC day hold, as a reader sees it, and the latest time a row it read was written. */
export interface DayRead {
  readonly records: ByList<readonly Stored[]>;
  readonly touchedAt: Temporal.Instant | undefined;
}

/**
 * The records of one device and UTC day that are visible: the day's 24 hour keys in one load, the
 * device's range deletions page by page, and each hour row through `visibleContent`, so what a
 * recorded deletion hides is gone. The lists are in the rows' order, not the key order: whoever
 * digests them sorts them. `touchedAt` is the latest creation or update time of the hour rows and
 * deletions read.
 */
export function* readDay(
  ctx: ReadContext<TracksBase>,
  deviceId: Id<'devices.device'>,
  day: Temporal.PlainDate,
): Gen<DayRead> {
  const deletions = yield* allPages((after) =>
    ctx.load.tracks.rangeDeletion.many({
      where: {
        deviceId,
        ...(after === undefined ? {} : { id: { gt: after as Id<'tracks.rangeDeletion'> } }),
      },
      sort: [{ field: 'id', direction: 'asc' }],
      limit: pageSize,
    }),
  );
  const rows = yield* ctx.load.tracks.trackHour.many({
    where: { deviceId, hour: { in: hoursOf(day) } },
    limit: 24,
  });
  const pending = deletions.filter(({ done }) => !done);
  const contents = rows.map((row) =>
    visibleContent(JSON.parse(row.content) as HourContent, pending),
  );
  const times = [...rows, ...deletions].flatMap((row) => [row.createdAt, row.updatedAt]);
  const listOf = (list: (typeof hourLists)[number]) => contents.flatMap((content) => content[list]);
  return {
    records: {
      positions: listOf('positions'),
      visits: listOf('visits'),
      trips: listOf('trips'),
      events: listOf('events'),
    },
    touchedAt: times.sort(Temporal.Instant.compare).at(-1),
  };
}
