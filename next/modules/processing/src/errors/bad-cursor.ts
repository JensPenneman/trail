import { defineError } from '@keelwerk/core';

export const badCursor = defineError('processing.bad_cursor', {
  kind: 'validation',
  message: 'Not a cursor of this list.',
});
