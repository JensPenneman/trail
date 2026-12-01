import { defineError } from '@keelwerk/core';

export const importRecorded = defineError('tracks.import_recorded', {
  kind: 'conflict',
  message: 'The import of the seed is already recorded.',
});
