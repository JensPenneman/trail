import type { Id } from '@keelwerk/core';
import { monthOf } from './month-of.ts';
import type { Reading } from './reading.ts';
import type { StoredSegment } from './stored-segment.ts';

/**
 * The corrections of the owner that set this move: the one the segment names as the one that
 * applies (it may be a quick toggle that covers several moves) and the corrections of the move's
 * own span, none of them revoked.
 */
export function* settingOf(ctx: Reading, deviceId: Id<'devices.device'>, segment: StoredSegment) {
  const rows = yield* ctx.load.processing.modeOverride.many({
    where: { deviceId, month: monthOf(segment.startT) },
    limit: 1000,
  });
  const named = (segment.features.override as { id?: unknown } | null)?.id;
  const own = (row: (typeof rows)[number]) =>
    row.kind === 'segment' &&
    row.fromAt.epochMilliseconds === segment.startT * 1000 &&
    row.toAt?.epochMilliseconds === segment.endT * 1000;
  const live = rows.filter((row) => row.revokedAt === undefined || row.revokedAt === null);
  const found = live.filter((row) => row.id === named || own(row));
  const outside =
    typeof named === 'string' && !rows.some((row) => row.id === named)
      ? yield* ctx.load.processing.modeOverride.byId(named as Id<'processing.modeOverride'>)
      : undefined;
  if (
    outside !== undefined &&
    outside.deviceId === deviceId &&
    (outside.revokedAt === undefined || outside.revokedAt === null)
  )
    found.push(outside);
  return found;
}
