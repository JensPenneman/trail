import { defineError } from '@keelwerk/core';

/** An unknown id, a malformed one and another person's segment all answer alike: no probing. */
export const noSuchSegment = defineError('processing.no_such_segment', {
  kind: 'not_found',
  message: 'No such segment.',
});
