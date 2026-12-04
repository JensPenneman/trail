import { continuesBefore } from './continues-before.ts';
import type { StoredSegment } from './stored-segment.ts';

/** When the stay of the segment at `index` began, if after `since`: the latest segment up to it that continues none before it. */
export function stayStartedAfter(
  list: readonly StoredSegment[],
  index: number,
  since: number,
): number | null {
  for (let at = index; at >= 0; at -= 1) {
    const part = list[at] as StoredSegment;
    if (part.startT <= since) return null;
    if (!continuesBefore(list, at)) return part.startT;
  }
  return null;
}
