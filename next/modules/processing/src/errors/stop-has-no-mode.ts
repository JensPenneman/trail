import { defineError } from '@keelwerk/core';

export const stopHasNoMode = defineError('processing.stop_has_no_mode', {
  kind: 'conflict',
  message: 'A stop has no transport mode; set the mode of a move.',
});
