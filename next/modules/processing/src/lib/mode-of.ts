import type { StoredSegment } from './stored-segment.ts';

/** What a segment shows of the mode: the person's word, else the inferred one; none for a stop. */
export function modeOf(segment: StoredSegment) {
  const move = segment.kind === 'move';
  return {
    mode: move ? (segment.modeUser ?? segment.modeInferred) : null,
    modeInferred: move ? segment.modeInferred : null,
    modeUser: move ? segment.modeUser : null,
    needsReview: move && segment.features.review === true && segment.modeUser === null,
  };
}
