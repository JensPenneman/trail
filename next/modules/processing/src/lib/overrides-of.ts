import type { DecideContext, Gen, Id } from '@keelwerk/core';
import type { OverrideSpan } from '@trail-next/pipeline/processing/pipeline-types';
import type { ProcessingBase } from '../base.ts';
import { monthOf } from './month-of.ts';

/** The months from the one before the window's first to the one of its last, as keys. */
function monthsAround(from: number, to: number): string[] {
  const first = new Date(from * 1000);
  const months: string[] = [];
  for (
    let at = Date.UTC(first.getUTCFullYear(), first.getUTCMonth() - 1, 1);
    at <= to * 1000;
    at = Date.UTC(new Date(at).getUTCFullYear(), new Date(at).getUTCMonth() + 1, 1)
  )
    months.push(monthOf(at / 1000));
  return months;
}

/**
 * The corrections that reach into a window (epoch seconds), as the pipeline reads them: the device's
 * rows of the window's months and the month before (a toggle ends at the first stop, so none runs
 * longer), not revoked, from before the window's end and not over before its start, in the order
 * they were made. Only the corrections of the device in the call are read.
 */
export function* overridesOf(
  ctx: DecideContext<ProcessingBase>,
  deviceId: Id<'devices.device'>,
  from: number,
  to: number,
): Gen<OverrideSpan[]> {
  const rows = yield* ctx.load.processing.modeOverride.many({
    where: { deviceId, month: { in: monthsAround(from, to) } },
    limit: 1000,
  });
  return rows
    .filter(
      (row) =>
        (row.revokedAt ?? null) === null &&
        row.fromAt.epochMilliseconds <= to * 1000 &&
        (row.toAt === undefined || row.toAt === null || row.toAt.epochMilliseconds >= from * 1000),
    )
    .sort(
      (a, b) =>
        a.madeAt.epochMilliseconds - b.madeAt.epochMilliseconds ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
    .map(
      (row): OverrideSpan => ({
        id: row.id,
        kind: row.kind,
        mode: row.mode,
        from: row.fromAt.epochMilliseconds / 1000,
        to: row.toAt === undefined || row.toAt === null ? null : row.toAt.epochMilliseconds / 1000,
        endsBy: null,
        stoppedBefore: false,
        createdAt: row.madeAt.epochMilliseconds / 1000,
        source: row.source,
      }),
    );
}
