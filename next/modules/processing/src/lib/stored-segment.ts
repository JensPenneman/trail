import type { InferredSegment } from '@trail-next/pipeline/processing/pipeline-types';

/** A segment as a segment day holds it: the pipeline's segment under its id. */
export type StoredSegment = InferredSegment & { id: string };
