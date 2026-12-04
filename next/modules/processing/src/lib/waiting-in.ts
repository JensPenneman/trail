import type { Gen, Id } from '@keelwerk/core';
import type { Reading } from './reading.ts';

const mostRows = 1000;

/**
 * Whether the devices have dirty ranges that reach into `[from, to)` (epoch seconds), or after
 * `from` alone when `to` is left out: points there still wait to be processed. The ranges are
 * sealed, so they are read and compared here; a full page counts as waiting, whatever it holds.
 */
export function* waitingIn(
  ctx: Reading,
  deviceIds: readonly Id<'devices.device'>[],
  from: number,
  to = Number.POSITIVE_INFINITY,
): Gen<boolean> {
  if (deviceIds.length === 0) return false;
  const rows = yield* ctx.load.processing.dirtyRange.many({
    where: { deviceId: { in: [...deviceIds] } },
    limit: mostRows,
  });
  return (
    rows.length === mostRows ||
    rows.some(
      (row) =>
        row.rangeFrom.epochMilliseconds < to * 1000 && row.rangeTo.epochMilliseconds > from * 1000,
    )
  );
}
