import type { DecideContext, Gen, Id } from '@keelwerk/core';
import type { ProcessingBase } from '../base.ts';
import { chunksOf } from './chunks-of.ts';
import { hourStart } from './hour-start.ts';
import { hoursBetween } from './hours-between.ts';
import { hoursPerRead } from './hours-per-read.ts';
import { type HourRecords, readHours } from './read-window.ts';
import type { StoredSegment } from './stored-segment.ts';
import { windowReach as reach } from './window-reach.ts';

const hourS = 3600;

const points = (hours: readonly HourRecords[]) =>
  hours.reduce((sum, hour) => sum + hour.points.length, 0);

/**
 * The hours grown to whole segments: the stored segment that runs on past the window's end, and
 * the one that began before its start (not while older hours are still to come), are worked out
 * again as a whole, at most two days out, forward first, each whole or not at all within the
 * points a pass takes. What does not fit stays as it is and is cut at the edge when the results
 * are stored (`cutPiece`). The hours of a side are read in turns and let go as soon as they hold
 * more points than the room left, so a pass holds at most `maxPoints` and one turn of hours.
 */
export function* growWindow(
  ctx: DecideContext<ProcessingBase>,
  deviceId: Id<'devices.device'>,
  stored: readonly StoredSegment[],
  core: readonly string[],
  hours: readonly HourRecords[],
  back: boolean,
  maxPoints: number,
): Gen<{ keys: string[]; hours: HourRecords[] }> {
  const from = hourStart(core[0] as string);
  const to = hourStart(core.at(-1) as string) + hourS;
  const keys = [...core];
  const all = [...hours];
  let room = maxPoints - points(hours);
  const take = function* (wanted: string[], before: boolean) {
    const more: HourRecords[] = [];
    let held = 0;
    for (const turn of chunksOf(wanted, hoursPerRead)) {
      const read = yield* readHours(ctx, deviceId, turn);
      held += points(read);
      if (held > room) return;
      more.push(...read);
    }
    room -= held;
    keys.splice(before ? 0 : keys.length, 0, ...wanted);
    all.push(...more);
  };
  const ahead = stored.filter((segment) => segment.startT < to && segment.endT > to);
  if (ahead.length > 0)
    yield* take(
      hoursBetween(to, Math.min(Math.max(...ahead.map((s) => s.endT)), to + reach - 1)),
      false,
    );
  const behind = stored.filter((segment) => segment.startT < from && segment.endT > from);
  if (back && behind.length > 0)
    yield* take(
      hoursBetween(Math.max(Math.min(...behind.map((s) => s.startT)), from - reach), from - 1),
      true,
    );
  return { keys, hours: all };
}
