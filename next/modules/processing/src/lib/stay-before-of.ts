import type { StayBefore } from '@trail-next/pipeline/processing/pipeline-types';
import type { StopShape } from '@trail-next/pipeline/processing/stop-shape';
import { stayStartedAfter } from './stay-started-after.ts';
import { stopShapeOf } from './stop-shape-of.ts';
import type { StoredSegment } from './stored-segment.ts';

/**
 * The stored stop the window begins in or right after, as the window leaves it (ending at its start
 * at the latest, at `end` where it lasts beyond), with when its stay began if after `since`.
 */
export function stayBeforeOf(
  stored: readonly StoredSegment[],
  from: number,
  since: number,
  endAtFrom: StopShape['end'] | undefined,
): StayBefore | null {
  const before = stored.filter((segment) => segment.startT < from);
  const index = before.length - 1;
  const stop = before[index];
  if (stop === undefined || stop.kind !== 'stop') return null;
  const shape = stopShapeOf(stop);
  return {
    ...shape,
    endT: Math.min(stop.endT, from),
    end: stop.endT > from && endAtFrom !== undefined ? endAtFrom : stop.end,
    stayStartT: stayStartedAfter(before, index, since),
  };
}
