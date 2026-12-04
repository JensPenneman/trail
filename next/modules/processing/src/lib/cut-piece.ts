import { pieceValues } from '@trail-next/pipeline/processing/piece-values';
import { segmentId } from './segment-id.ts';
import type { StoredSegment } from './stored-segment.ts';

/**
 * The part of a stored segment that stays when a window cuts it at `at` (epoch seconds): the head
 * (the segment up to `at`, same id) or the tail (from `at` to its end, under the id of a segment
 * that starts there). It counts what it holds of its own, from the kept points it is given (the
 * points of its own span), and keeps the mode and the rest of the whole until a window over it
 * works it out again.
 */
export function cutPiece(
  segment: StoredSegment,
  side: 'head' | 'tail',
  at: number,
  deviceId: string,
  points: Parameters<typeof pieceValues>[1],
): StoredSegment {
  const span =
    side === 'head' ? { startT: segment.startT, endT: at } : { startT: at, endT: segment.endT };
  const values = pieceValues(segment.kind, points, span, segment.features);
  return {
    ...segment,
    id: side === 'head' ? segment.id : segmentId(deviceId, at),
    startT: span.startT,
    endT: span.endT,
    pointCount: values.pointCount,
    distanceM: values.distanceM,
    start: values.start ?? segment.start,
    end: values.end ?? segment.end,
    centroid: values.centroid ?? segment.centroid,
    features: values.features,
  };
}
