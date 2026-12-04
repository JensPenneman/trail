import type { StoredSegment } from './stored-segment.ts';

/** The end of the span of a piece's own points: a stop's last point of its own when it ends before. */
export function ownEnd(segment: StoredSegment, until: number): number {
  const { lastPointT: last } = segment.features;
  return segment.kind === 'stop' && typeof last === 'number' ? Math.min(until, last) : until;
}
