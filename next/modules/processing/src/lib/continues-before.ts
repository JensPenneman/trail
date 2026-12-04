import { continuesStop } from '@trail-next/pipeline/processing/stay-parts';
import { stopShapeOf } from './stop-shape-of.ts';
import type { StoredSegment } from './stored-segment.ts';

/** Whether the stop at `index` continues the segment before it: the two are one stay. */
export function continuesBefore(list: readonly StoredSegment[], index: number): boolean {
  const part = list[index];
  const before = list[index - 1];
  return (
    part !== undefined &&
    before !== undefined &&
    part.kind === 'stop' &&
    before.kind === 'stop' &&
    continuesStop(stopShapeOf(before), stopShapeOf(part))
  );
}
