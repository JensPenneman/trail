import type { Gen, Id } from '@keelwerk/core';
import { moveOverAfterS } from '@trail-next/pipeline/transport';
import { moveNotOver } from '../errors/move-not-over.ts';
import type { Reading } from './reading.ts';
import type { StoredSegment } from './stored-segment.ts';
import { waitingIn } from './waiting-in.ts';

/**
 * Refuses a correction of a move that is still under way (docs/architecture.md §17.5). A move is
 * over once a later segment of the device exists (`stored` holds the days after it), or
 * `moveOverAfterS` passed since its last point and no point after it waits to be processed: only such
 * a point can still extend it. Stops are not judged.
 */
export function* assertMoveOver(
  ctx: Reading,
  deviceId: Id<'devices.device'>,
  segment: StoredSegment,
  stored: readonly StoredSegment[],
): Gen<void> {
  if (segment.kind !== 'move' || stored.some((one) => one.startT > segment.startT)) return;
  const silent = ctx.clock.now().epochMilliseconds / 1000 - segment.endT >= moveOverAfterS;
  if (!silent || (yield* waitingIn(ctx, [deviceId], segment.endT))) throw moveNotOver();
}
