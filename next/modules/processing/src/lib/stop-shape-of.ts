import type { StopShape } from '@trail-next/pipeline/processing/stop-shape';
import type { StoredSegment } from './stored-segment.ts';

/** What the stay rule reads of a stored segment. */
export const stopShapeOf = (segment: StoredSegment): StopShape => {
  const { spreadM } = segment.features;
  return {
    startT: segment.startT,
    endT: segment.endT,
    start: segment.start,
    end: segment.end,
    centroid: segment.centroid,
    spreadM: typeof spreadM === 'number' ? spreadM : null,
  };
};
