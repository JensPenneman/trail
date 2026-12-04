import type { Gen, Id, ReadContext } from '@keelwerk/core';
import type { TracksBase } from '../base.ts';

/** How many hour rows one load asks for: the text of a turn is all that is held at once. */
const hoursPerLoad = 24;

/** One hour row as a reader sees it: its key, its number of positions when it was kept, and its text. */
export interface HourRow {
  readonly hour: string;
  readonly positions?: number | undefined;
  readonly content: string;
}

/**
 * The hour rows of a device by the keys asked for, in turns of {@link hoursPerLoad} keys, each row
 * in the order of the keys. `visit` answers true when it has all it needs: no further turn is read.
 * Keys with no row are skipped.
 */
export function* readHours(
  ctx: Pick<ReadContext<TracksBase>, 'load'>,
  deviceId: Id<'devices.device'>,
  keys: readonly string[],
  visit: (row: HourRow) => boolean,
): Gen<void> {
  for (let at = 0; at < keys.length; at += hoursPerLoad) {
    const chunk = keys.slice(at, at + hoursPerLoad);
    const rows = yield* ctx.load.tracks.trackHour.many({
      where: { deviceId, hour: { in: chunk } },
      limit: chunk.length,
    });
    const order = new Map(chunk.map((key, index) => [key, index]));
    const sorted = [...rows].sort((a, b) => (order.get(a.hour) ?? 0) - (order.get(b.hour) ?? 0));
    for (const row of sorted) if (visit(row)) return;
  }
}
