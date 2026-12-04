import type { Id } from '@keelwerk/core';
import { familyOf } from '@trail-next/pipeline/processing/travel-family';
import { toggleEndingStopS } from '@trail-next/pipeline/transport';
import { monthOf } from './month-of.ts';
import type { Reading } from './reading.ts';
import type { StoredSegment } from './stored-segment.ts';

const monthS = 31 * 86_400;

/**
 * Whether the served segments end a quick toggle that began at `from` (epoch seconds): a stay of
 * `toggleEndingStopS` or more that began after it, or, after any stay that began after it, a move
 * of another kind of travel. A stay the toggle was set in neither ends it nor counts as after it.
 */
function ended(
  mode: Parameters<typeof familyOf>[0],
  from: number,
  served: readonly StoredSegment[],
): boolean {
  const family = familyOf(mode);
  let afterStop = false;
  for (const segment of served) {
    if (segment.startT <= from) continue;
    if (segment.kind === 'stop') {
      if (segment.endT - segment.startT >= toggleEndingStopS) return true;
      afterStop = true;
    } else if (afterStop && family !== null && segment.modeInferred !== null) {
      const inferred = familyOf(segment.modeInferred);
      if (inferred !== null && inferred !== family) return true;
    }
  }
  return false;
}

/**
 * The quick toggle of the device in force at `now` (epoch seconds): not revoked, begun, not past
 * its end, and ended by nothing the passes found since (`served`, from the toggle's start on); the
 * latest one made. A toggle ends at the first stop, so the month before is as far back as one runs.
 */
export function* openToggle(
  ctx: Reading,
  deviceId: Id<'devices.device'>,
  now: number,
  served: readonly StoredSegment[],
) {
  const rows = yield* ctx.load.processing.modeOverride.many({
    where: { deviceId, month: { in: [monthOf(now), monthOf(now - monthS)] } },
    limit: 1000,
  });
  return rows
    .filter(
      (row) =>
        row.kind === 'toggle' &&
        (row.revokedAt === undefined || row.revokedAt === null) &&
        row.fromAt.epochMilliseconds <= now * 1000 &&
        (row.toAt === undefined || row.toAt === null || row.toAt.epochMilliseconds > now * 1000) &&
        !ended(row.mode, row.fromAt.epochMilliseconds / 1000, served),
    )
    .sort((a, b) => b.madeAt.epochMilliseconds - a.madeAt.epochMilliseconds)
    .at(0);
}
